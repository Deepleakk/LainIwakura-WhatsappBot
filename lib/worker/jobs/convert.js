/**
 * jobs/convert.js — job KONVERSI MEDIA (ffmpeg) buat child process pool.
 *
 * Dipakai 4 command tools: .toimg / .toaud / .tovid / .togif. Semua encode
 * jalan DI PROSES ANAK (`jalankanMedia('convert.*', ...)`) supaya main thread
 * cuma megang Buffer hasil, bukan proses ffmpeg yang bisa nge-hang.
 *
 * op:
 *   convert.toimage  { buffer }                        → { buffer(PNG), lebar, tinggi }
 *   convert.toaudio  { buffer }                        → { buffer(MP3), detik }
 *   convert.tovideo  { buffer, animasi?, durasi? }     → { buffer(MP4), detik, lebar, tinggi, thumb }
 *   convert.togif    { buffer, fps?, lebar? }          → { gif, mp4, detik, lebar, tinggi, thumb }
 *   convert.thumb    { buffer }                        → { buffer(JPEG) } — frame pertama buat jpegThumbnail
 *
 * CATATAN WEBP ANIMASI: ffmpeg-static yang dipakai proyek ini punya decoder webp
 * NATIVE yang cuma bisa frame pertama/diam — animated WebP (stiker WA) gagal
 * decode ("image data not found"). Karena itu stiker webp dijembatani dulu pakai
 * sharp (libvips baca animasi webp): animasi → GIF, diam → PNG. Baru sesudahnya
 * ffmpeg yang pegang. Ini satu-satunya bagian yang pakai sharp, dan tetap di
 * dalam proses anak (libvips ga pernah ke-load di main thread).
 *
 * ATURAN: jangan import ffmpeg/sharp di top-level — lazy di handler biar anak
 * start cepat. Semua file kerja di folder temp yang dihapus lagi.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const ex = promisify(execFile)
const TIMEOUT_MS = 120_000
const MAX_BUFFER = 8 * 1024 * 1024
const BATAS_THUMB = 16 * 1024 // WA sering tidak render jpegThumbnail yang kegedean

/**
 * cache path ffmpeg/ffprobe.
 * Log 539: ambil dari ffbin.siapkanFfmpeg() LANGSUNG — jangan import
 * ffmpeg-setup.js karena modul itu ikut memuat fluent-ffmpeg di proses anak
 * (berat & bisa gagal kalau paketnya bermasalah), padahal di sini cuma butuh path.
 */
let encoderAv1Cache = null
/** Deteksi encoder AV1 yang tersedia di ffmpeg runtime (fallback libx264). */
async function pilihEncoderAv1() {
    if (encoderAv1Cache) return encoderAv1Cache
    const { ffmpeg } = await muatAlat()
    try {
        const { stdout } = await ex(ffmpeg, ['-hide_banner', '-encoders'], {
            timeout: 15_000,
            maxBuffer: 2 * 1024 * 1024
        })
        if (/\blibsvtav1\b/.test(stdout)) encoderAv1Cache = 'libsvtav1'
        else if (/\blibaom-av1\b/.test(stdout)) encoderAv1Cache = 'libaom-av1'
        else encoderAv1Cache = 'libx264'
    } catch {
        encoderAv1Cache = 'libx264'
    }
    return encoderAv1Cache
}

let alat = null
async function muatAlat() {
    if (!alat) {
        const m = await import('../../function/ffbin.js')
        let ffmpeg = null
        let ffprobe = null
        try {
            const s = m.siapkanFfmpeg()
            ffmpeg = s?.ffmpegPath || null
            ffprobe = s?.ffprobePath || null
        } catch { /* biar ffmpegRun yang kasih error jelas */ }
        alat = { ffmpeg: ffmpeg || 'ffmpeg', ffprobe: ffprobe || 'ffprobe' }
    }
    return alat
}

/** sharp cuma dipakai buat ngebaca webp animasi (ffmpeg-static ga bisa). */
let sharpSiap = null
function muatSharp() {
    if (!sharpSiap) {
        sharpSiap = import('sharp')
            .then(({ default: sharp }) => {
                try { sharp.cache(false) } catch { /* versi lama */ }
                try { sharp.concurrency(1) } catch { /* noop */ }
                return sharp
            })
            .catch((err) => { sharpSiap = null; throw err })
    }
    return sharpSiap
}

function keBuffer(nilai) {
    if (Buffer.isBuffer(nilai)) return nilai
    if (nilai instanceof Uint8Array) return Buffer.from(nilai.buffer, nilai.byteOffset, nilai.byteLength)
    if (nilai instanceof ArrayBuffer) return Buffer.from(nilai)
    throw new TypeError('payload.buffer harus Buffer/Uint8Array/ArrayBuffer')
}

const ascii = (buf, a, b) => (buf.length >= b ? buf.toString('ascii', a, b) : '')

/** Tebak ekstensi input dari magic bytes (buat nama file temp; isinya tetap diprobe ffmpeg). */
function ekstensi(buf) {
    if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'webp'
    const gif = ascii(buf, 0, 6)
    if (gif === 'GIF87a' || gif === 'GIF89a') return 'gif'
    if (ascii(buf, 4, 8) === 'ftyp') return 'mp4'
    if (ascii(buf, 0, 4) === 'OggS') return 'ogg'
    if (ascii(buf, 0, 4) === 'fLaC') return 'flac'
    if (ascii(buf, 0, 3) === 'ID3') return 'mp3'
    if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'png'
    if (buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpg'
    if (buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'webm'
    if (buf.length > 1 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3'
    return 'bin'
}

/** WebP ANIMASI = ada chunk ANIM/ANMF (ffmpeg ga bisa decode ini). */
function webpAnimasi(buf) {
    return ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP' &&
        (buf.includes(Buffer.from('ANIM')) || buf.includes(Buffer.from('ANMF')))
}

async function denganTemp(fn) {
    const dir = await mkdtemp(join(tmpdir(), 'conv-'))
    try {
        return await fn(dir)
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => { })
    }
}

/** Jalanin ffmpeg dengan argumen array (tanpa shell). */
async function ffmpegRun(args, { timeoutMs = TIMEOUT_MS } = {}) {
    const { ffmpeg } = await muatAlat()
    try {
        await ex(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], {
            timeout: timeoutMs,
            maxBuffer: MAX_BUFFER
        })
    } catch (err) {
        if (err?.code === 'ENOENT') {
            throw new Error(`ffmpeg tidak ditemukan di "${ffmpeg}" (ENOENT) — cek .ffbin / pasang ffmpeg-static atau @ffmpeg-installer/ffmpeg`)
        }
        const pesan = String(err?.stderr || err?.message || err).trim().split('\n').slice(-3).join(' | ')
        throw new Error(`ffmpeg gagal (${ffmpeg}): ${pesan.slice(0, 300) || 'tanpa pesan'}`)
    }
}

/**
 * Tulis payload jadi file yang bisa dibaca ffmpeg.
 *  - webp animasi → GIF (sharp), webp diam → PNG (sharp)
 *  - selain itu → file apa adanya (ffmpeg probe sendiri)
 */
async function siapkanInput(buf, dir, { gif = false } = {}) {
    const webp = ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP'
    if (!webp) {
        const jalur = join(dir, `masuk.${ekstensi(buf)}`)
        await writeFile(jalur, buf)
        return jalur
    }
    // semua webp lewat sharp (frame pertama/diam → PNG, animasi → GIF)
    const sharp = await muatSharp()
    const pakaiGif = gif && webpAnimasi(buf)
    const jalur = join(dir, pakaiGif ? 'bridge.gif' : 'bridge.png')
    const hasil = pakaiGif
        ? await sharp(buf, { animated: true }).gif().toBuffer()
        : await sharp(buf).png().toBuffer()
    if (!hasil?.length) throw new Error('sharp gagal decode webp')
    await writeFile(jalur, hasil)
    return jalur
}

/** Baca durasi + dimensi + fps + ada-ga stream audio/video. Gagal probe = 0 (jangan bikin job mati). */
async function info(file) {
    try {
        const { ffprobe } = await muatAlat()
        const { stdout } = await ex(ffprobe, [
            '-v', 'error',
            '-show_entries', 'format=duration:stream=codec_type,width,height,r_frame_rate',
            '-of', 'json', file
        ], { timeout: 30_000, maxBuffer: 1024 * 1024 })
        const data = JSON.parse(stdout || '{}')
        const streams = Array.isArray(data.streams) ? data.streams : []
        const v = streams.find((s) => s.codec_type === 'video')
        const a = streams.find((s) => s.codec_type === 'audio')
        const detik = Number(data.format?.duration)
        const [rfA, rfB] = String(v?.r_frame_rate || '').split('/').map(Number)
        const fps = rfB ? rfA / rfB : (Number.isFinite(rfA) ? rfA : 0)
        return {
            detik: Number.isFinite(detik) ? detik : 0,
            lebar: Number(v?.width) || 0,
            tinggi: Number(v?.height) || 0,
            fps: Number.isFinite(fps) ? fps : 0,
            adaVideo: !!v,
            adaAudio: !!a
        }
    } catch {
        return { detik: 0, lebar: 0, tinggi: 0, fps: 0, adaVideo: false, adaAudio: false }
    }
}

/**
 * Kecilkan JPEG thumbnail sampai <= BATAS_THUMB (16 KB) via sharp.
 * WA tidak menampilkan preview (abu-abu) kalau jpegThumbnail kegedean.
 * Gagal sharp → balikin JPEG asal (lebih baik daripada tanpa thumbnail).
 */
async function kecilkanThumbJpeg(jpeg) {
    if (!jpeg?.length || jpeg.length <= BATAS_THUMB) return jpeg
    let sharp
    try { sharp = await muatSharp() } catch { return jpeg }
    let terkecil = jpeg
    for (const lebar of [96, 72, 64, 48, 32]) {
        for (const kualitas of [60, 45, 30, 20]) {
            try {
                const hasil = await sharp(jpeg)
                    .rotate()
                    .flatten({ background: '#ffffff' })
                    .resize({ width: lebar, withoutEnlargement: true })
                    .jpeg({ quality: kualitas })
                    .toBuffer()
                if (!hasil?.length) continue
                if (hasil.length < terkecil.length) terkecil = hasil
                if (hasil.length <= BATAS_THUMB) return hasil
            } catch { /* coba kombinasi lain */ }
        }
    }
    return terkecil
}

/**
 * Frame pertama dari sebuah media → JPEG kecil (<= 16 KB) buat `jpegThumbnail` proto.
 * `buf` opsional: kalau ffmpeg gagal dan input berupa gambar (jpg/png/webp/gif),
 * sharp dipakai sebagai fallback langsung (Log 539).
 */
async function buatThumb(sumber, dir, buf = null) {
    const keluar = join(dir, 'thumb.jpg')
    let jpeg = null
    try {
        // Thumb jpegThumbnail ala WA: kecil (~72 px, bukan 320) — preview buram
        // yang ringan, bukan gambar penuh yang bikin klien malas render.
        await ffmpegRun([
            '-i', sumber, '-frames:v', '1',
            '-vf', "scale='max(2,trunc(min(72,iw)/2)*2)':-2:flags=lanczos",
            '-q:v', '6', '-update', '1', keluar
        ])
        jpeg = await readFile(keluar)
    } catch (err) {
        if (!buf) throw err
        let sharp
        try { sharp = await muatSharp() } catch { throw err }
        try {
            jpeg = await sharp(buf, { pages: 1 })
                .rotate()
                .flatten({ background: '#ffffff' })
                .resize({ width: 72, withoutEnlargement: true })
                .jpeg({ quality: 55 })
                .toBuffer()
        } catch {
            throw err
        }
    }
    return await kecilkanThumbJpeg(jpeg)
}

export const JOBS_CONVERT = {
    /**
     * convert.thumb — frame pertama video / gambar / stiker → JPEG kecil
     * buat `jpegThumbnail` proto (Log 534: semua kirim video/foto dapat
     * thumbnail dari ffmpeg supaya preview tidak abu-abu/hitam).
     */
    async 'convert.thumb'(payload = {}) {
        const buf = keBuffer(payload.buffer)
        if (!buf.length) throw new Error('buffer kosong')
        return denganTemp(async (dir) => {
            const masuk = await siapkanInput(buf, dir)
            const thumb = await buatThumb(masuk, dir, buf)
            if (!thumb?.length) throw new Error('thumbnail kosong')
            return { buffer: thumb }
        })
    },

    /** convert.toimage — stiker webp / video / gif / gambar → PNG (frame pertama). */
    async 'convert.toimage'(payload = {}) {
        const buf = keBuffer(payload.buffer)
        return denganTemp(async (dir) => {
            if (webpAnimasi(buf)) {
                // stiker animasi: frame pertama via sharp (ffmpeg ga bisa decode)
                const sharp = await muatSharp()
                const png = await sharp(buf, { pages: 1 }).png().toBuffer()
                if (!png?.length) throw new Error('hasil konversi gambar kosong')
                const jalur = join(dir, 'frame.png')
                await writeFile(jalur, png)
                const md = await info(jalur)
                return { buffer: png, lebar: md.lebar, tinggi: md.tinggi }
            }
            const masuk = await siapkanInput(buf, dir)
            const keluar = join(dir, 'keluar.png')
            await ffmpegRun([
                '-i', masuk,
                '-frames:v', '1',
                '-vf', "scale='min(720,iw)':-2",
                '-update', '1',
                keluar
            ])
            const hasil = await readFile(keluar)
            if (!hasil.length) throw new Error('hasil konversi gambar kosong')
            const md = await info(keluar)
            return { buffer: hasil, lebar: md.lebar, tinggi: md.tinggi }
        })
    },

    /** convert.toaudio — video / voice / audio / video note → MP3 mono. */
    async 'convert.toaudio'(payload = {}) {
        const buf = keBuffer(payload.buffer)
        return denganTemp(async (dir) => {
            const masuk = await siapkanInput(buf, dir)
            const keluar = join(dir, 'keluar.mp3')
            const md = await info(masuk)
            if (md.adaVideo && !md.adaAudio) {
                throw new Error('media sumber tidak punya track audio (video tanpa suara)')
            }
            await ffmpegRun([
                '-i', masuk,
                '-vn',
                '-c:a', 'libmp3lame',
                '-b:a', payload.bitrate || '96k',
                '-ar', '44100',
                '-ac', '1',
                keluar
            ])
            const hasil = await readFile(keluar)
            if (!hasil.length) throw new Error('hasil ekstrak audio kosong')
            return {
                buffer: hasil,
                detik: Math.max(1, Math.round(md.detik || 0))
            }
        })
    },

    /** convert.tovideo — stiker animasi / gif → MP4; gambar diam → MP4 3 detik. */
    async 'convert.tovideo'(payload = {}) {
        const buf = keBuffer(payload.buffer)
        const animasi = payload.animasi !== false
        const durasi = Math.max(1, Math.min(30, Number(payload.durasi) || 3))
        return denganTemp(async (dir) => {
            const masuk = await siapkanInput(buf, dir, { gif: webpAnimasi(buf) })
            const keluar = join(dir, 'keluar.mp4')
            const sumberInput = animasi
                ? ['-i', masuk]
                : ['-loop', '1', '-t', String(durasi), '-i', masuk]
            await ffmpegRun([
                ...sumberInput,
                '-an',
                '-c:v', 'libx264',
                '-preset', 'veryfast',
                '-crf', '23',
                '-pix_fmt', 'yuv420p',
                '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos,fps=15',
                '-movflags', '+faststart',
                keluar
            ])
            const hasil = await readFile(keluar)
            if (!hasil.length) throw new Error('hasil konversi video kosong')
            const md = await info(keluar)
            const thumb = await buatThumb(keluar, dir)
            return {
                buffer: hasil,
                detik: Math.max(1, Math.round(md.detik || 0)),
                lebar: md.lebar,
                tinggi: md.tinggi,
                thumb
            }
        })
    },

    /**
     * convert.togif — video / stiker animasi → GIF (palette 2-pass), lalu GIF
     * itu di-mux ulang ke MP4 (container yang beneran dipakai WhatsApp buat
     * `gifPlayback`). Dua-duanya dibalikin: `gif` buat arsip/cek ukuran,
     * `mp4` buat dikirim.
     */
    async 'convert.togif'(payload = {}) {
        const buf = keBuffer(payload.buffer)
        const fps = Math.max(4, Math.min(24, Number(payload.fps) || 12))
        const lebarMaks = Math.max(120, Math.min(720, Number(payload.lebar) || 480))
        return denganTemp(async (dir) => {
            const masuk = await siapkanInput(buf, dir, { gif: webpAnimasi(buf) })
            const gifPath = join(dir, 'keluar.gif')
            const mp4Path = join(dir, 'keluar.mp4')

            // palettegen + paletteuse = GIF ga beralias, ukuran lebih wajar.
            // ';' misahin dua cabang filtergraph dari split.
            const graph = `fps=${fps},scale='min(${lebarMaks},iw)':-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer`
            await ffmpegRun(['-i', masuk, '-an', '-vf', graph, '-loop', '0', gifPath])

            const gif = await readFile(gifPath)
            if (!gif.length) throw new Error('hasil GIF kosong')

            await ffmpegRun([
                '-i', gifPath,
                '-an',
                '-c:v', 'libx264',
                '-preset', 'veryfast',
                '-crf', '23',
                '-pix_fmt', 'yuv420p',
                '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
                '-movflags', '+faststart',
                mp4Path
            ])
            const mp4 = await readFile(mp4Path)
            if (!mp4.length) throw new Error('GIF → MP4 kosong')
            const md = await info(mp4Path)
            const thumb = await buatThumb(mp4Path, dir)
            return {
                gif,
                mp4,
                detik: Math.max(1, Math.round(md.detik || 0)),
                lebar: md.lebar,
                tinggi: md.tinggi,
                thumb
            }
        })
    },
    /**
     * convert.normalize — normalisasi video biar didukung WhatsApp & semua HP.
     * Codec video AV1 (libsvtav1 → libaom-av1 → fallback libx264), CRF 22,
     * yuv420p, faststart; audio AAC 144kbps (~120–150k).
     * - fps SELALU dikunci 30 (biar WA tidak kompres saat kirim status/grup)
     * - lebar > 700 → diturunkan ke 700 (tanpa upscale, dimensi genap).
     *   "Resolusi 700" = lebar maksimal 700 px.
     */
    async 'convert.normalize'(payload = {}) {
        const buf = keBuffer(payload.buffer)
        return denganTemp(async (dir) => {
            const masuk = await siapkanInput(buf, dir)
            const keluar = join(dir, 'keluar.mp4')
            const vf = [
                'fps=30',
                "scale='trunc(min(700,iw)/2)*2':-2:flags=lanczos"
            ].join(',')
            const encoder = await pilihEncoderAv1()
            const opsiVideo = encoder === 'libsvtav1'
                ? ['-c:v', 'libsvtav1', '-preset', '8', '-crf', '22']
                : encoder === 'libaom-av1'
                    ? ['-c:v', 'libaom-av1', '-cpu-used', '8', '-row-mt', '1', '-crf', '22', '-b:v', '0']
                    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22']
            await ffmpegRun([
                '-y', '-hide_banner', '-loglevel', 'error',
                '-i', masuk,
                ...opsiVideo,
                '-pix_fmt', 'yuv420p',
                '-vf', vf,
                '-c:a', 'aac',
                '-b:a', '144k',
                '-movflags', '+faststart',
                keluar
            ])

            const hasil = await readFile(keluar)
            if (!hasil.length) throw new Error('normalisasi video kosong')
            const md = await info(keluar)
            const thumb = await buatThumb(keluar, dir)
            return {
                buffer: hasil,
                detik: Math.max(1, Math.round(md.detik || 0)),
                lebar: md.lebar,
                tinggi: md.tinggi,
                thumb,
                remux: false
            }
        })
    }
}

export default JOBS_CONVERT
