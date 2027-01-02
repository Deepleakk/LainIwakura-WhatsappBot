/**
 * convert-media.js — helper bersama buat 4 command konversi:
 * `.toimg` (→ foto), `.toaud` (→ audio), `.tovid` (→ video), `.togif` (→ gif).
 *
 * Kenapa dipisah: keempat command butuh langkah yang SAMA — cari media di reply
 * (atau pesan sendiri), download lewat helper anti-gagal, encode di proses anak,
 * upload + petakan field crypto, lalu kirim. Logika yang di-copy 4x gampang
 * melenceng (mis. lupa mediaKey → media terkirim tapi penerima ga bisa download).
 *
 * ATURAN yang dipegang file ini:
 *  - Download WAJIB lewat `lib/handler/mediafetch.js` (bukan `.download()` mentah).
 *  - Encode WAJIB lewat pool child process (`jalankanMedia('convert.*', ...)`) —
 *    ffmpeg jalan di proses anak, main thread cuma nerima Buffer.
 *  - Kirim WAJIB upload dulu (`uploadMedia`) lalu petakan `fieldMedia` supaya
 *    url/directPath/mediaKey/fileSha256/fileEncSha256/fileLength/mediaKeyTimestamp
 *    lengkap. Tanpa itu media tampil di pengirim tapi GA BISA dibuka penerima.
 */
import { spawn } from 'node:child_process'
import { downloadMediaBuffer } from '../handler/mediafetch.js'
import { uploadMedia, fieldMedia } from './proto-media.js'
import { buatThumbFrame } from './thumbnail.js'

/** Target kompresi `kecilkanVideo()` — BUKAN gerbang kirim. */
// Permintaan owner 2026-12-13: "batas media apus aja" — gerbang ukuran di
// kirimFoto/kirimAudio/kirimVideo DIHAPUS, jadi media nggak ditolak bot sendiri
// lagi. Angka di bawah sekarang CUMA target kompresi otomatis: video yang lebih
// besar dari ini dikecilkan dulu biar nggak ditolak server WA (limit aslinya
// ±16 MB, jadi 15,5 MB itu cuma margin).
// Bisa diubah tanpa edit file: env `BATAS_VIDEO_MB`, `BATAS_AUDIO_MB`, dst.
const mb = (n) => Math.round(Number(n) * 1024 * 1024)
export const BATAS = {
    foto: mb(process.env.BATAS_FOTO_MB ?? 15),
    audio: mb(process.env.BATAS_AUDIO_MB ?? 15),
    video: mb(process.env.BATAS_VIDEO_MB ?? 15.5),
    gif: mb(process.env.BATAS_GIF_MB ?? 15.5)
}

const baca = (buf, a, b) => (buf.length >= b ? buf.toString('ascii', a, b) : '')

/**
 * Deteksi isi buffer dari magic bytes.
 * @returns {{ wadah:string, gambar:boolean, animasi:boolean, audio:boolean }}
 */
export function deteksiBuffer(buffer) {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || [])
    if (!buf.length) return { wadah: 'kosong', gambar: false, animasi: false, audio: false }

    if (baca(buf, 0, 4) === 'RIFF' && baca(buf, 8, 12) === 'WEBP') {
        // WebP animasi punya chunk ANIM/ANMF (VP8X dulu, baru ANIM)
        const animasi = buf.includes(Buffer.from('ANIM')) || buf.includes(Buffer.from('ANMF'))
        return { wadah: 'webp', gambar: true, animasi, audio: false }
    }
    const gif = baca(buf, 0, 6)
    if (gif === 'GIF87a' || gif === 'GIF89a') {
        // GIF animasi punya extension NETSCAPE2.0 (loop) atau >1 image descriptor
        const animasi = buf.includes(Buffer.from([0x21, 0xff, 0x0b])) || buf.includes(Buffer.from('NETSCAPE2.0'))
        return { wadah: 'gif', gambar: true, animasi, audio: false }
    }
    if (baca(buf, 4, 8) === 'ftyp') {
        return { wadah: 'mp4', gambar: true, animasi: true, audio: false }
    }
    if (baca(buf, 0, 4) === 'OggS') {
        return { wadah: 'ogg', gambar: false, animasi: false, audio: true }
    }
    if (baca(buf, 0, 4) === 'fLaC') {
        return { wadah: 'flac', gambar: false, animasi: false, audio: true }
    }
    if (baca(buf, 0, 3) === 'ID3' || (buf.length > 1 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) {
        return { wadah: 'mp3', gambar: false, animasi: false, audio: true }
    }
    if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) {
        return { wadah: 'png', gambar: true, animasi: false, audio: false }
    }
    if (buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8) {
        return { wadah: 'jpg', gambar: true, animasi: false, audio: false }
    }
    if (buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3) {
        return { wadah: 'webm', gambar: true, animasi: true, audio: false }
    }
    return { wadah: 'lain', gambar: false, animasi: false, audio: false }
}

/**
 * Cari media di pesan yang di-reply (diutamakan) atau pesan sendiri.
 * @returns {null|{ jenis:string, sumber:object, mime:string, nama:string,
 *                  ptt:boolean, gifPlayback:boolean, animasi:boolean, detikSumber:number }}
 *   jenis: sticker | image | video | gif | audio | ptv | document | null
 */
export function ambilMedia(msg) {
    if (!msg) return null
    const target = msg.quoted || msg
    const isi = target?.message || target?.rawMessage || null
    if (!isi || typeof isi !== 'object') return null

    const sticker = isi.stickerMessage
    const image = isi.imageMessage
    const video = isi.videoMessage
    const ptv = isi.ptvMessage
    const audio = isi.audioMessage
    const doc = isi.documentMessage

    const detikSumber = (raw) => Number(raw?.seconds) || 0

    if (sticker) {
        return {
            jenis: 'sticker',
            sumber: isi,
            mime: sticker.mimetype || 'image/webp',
            nama: 'sticker.webp',
            ptt: false,
            gifPlayback: false,
            animasi: !!sticker.isAnimated,
            detikSumber: detikSumber(sticker)
        }
    }
    if (image) {
        return {
            jenis: 'image',
            sumber: isi,
            mime: image.mimetype || 'image/jpeg',
            nama: 'gambar.jpg',
            ptt: false,
            gifPlayback: false,
            animasi: false,
            detikSumber: 0
        }
    }
    if (video) {
        return {
            jenis: video.gifPlayback ? 'gif' : 'video',
            sumber: isi,
            mime: video.mimetype || 'video/mp4',
            nama: video.gifPlayback ? 'animasi.gif' : 'video.mp4',
            ptt: false,
            gifPlayback: !!video.gifPlayback,
            animasi: true,
            detikSumber: detikSumber(video)
        }
    }
    if (ptv) {
        return {
            jenis: 'ptv',
            sumber: isi,
            mime: ptv.mimetype || 'video/mp4',
            nama: 'videonote.mp4',
            ptt: false,
            gifPlayback: false,
            animasi: true,
            detikSumber: detikSumber(ptv)
        }
    }
    if (audio) {
        return {
            jenis: 'audio',
            sumber: isi,
            mime: audio.mimetype || 'audio/ogg',
            nama: audio.ptt ? 'vn.ogg' : 'audio.ogg',
            ptt: !!audio.ptt,
            gifPlayback: false,
            animasi: false,
            detikSumber: detikSumber(audio)
        }
    }
    if (doc) {
        const mime = String(doc.mimetype || '')
        const nama = String(doc.fileName || 'dokumen')
        const ext = nama.split('.').pop()?.toLowerCase() || ''
        if (mime.startsWith('video/')) {
            return { jenis: 'video', sumber: isi, mime, nama, ptt: false, gifPlayback: false, animasi: true, detikSumber: detikSumber(doc) }
        }
        if (mime.startsWith('audio/')) {
            return { jenis: 'audio', sumber: isi, mime, nama, ptt: false, gifPlayback: false, animasi: false, detikSumber: detikSumber(doc) }
        }
        if (mime.startsWith('image/')) {
            return { jenis: 'image', sumber: isi, mime, nama, ptt: false, gifPlayback: false, animasi: false, detikSumber: 0 }
        }
        if (ext === 'gif' || mime === 'image/gif') {
            return { jenis: 'gif', sumber: isi, mime: 'image/gif', nama, ptt: false, gifPlayback: true, animasi: true, detikSumber: 0 }
        }
        return { jenis: 'document', sumber: isi, mime, nama, ptt: false, gifPlayback: false, animasi: false, detikSumber: 0 }
    }
    return null
}

/** Download media lewat helper anti-gagal (mediafetch → requestMediaReupload). */
export async function unduhMedia(msg, sumber) {
    const buf = await downloadMediaBuffer(msg.client, sumber, msg.event)
    if (!buf?.length) throw new Error('media kosong / gagal diunduh (coba kirim ulang medianya)')
    return Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
}

/** Jalanin op konversi di proses anak (pool). Op: 'convert.toimage' | 'convert.toaudio' | … */
export async function konversi(op, payload, opts = {}) {
    const { jalankanMedia } = await import('./media-worker-pool.js')
    return jalankanMedia(op, payload, { timeoutMs: opts.timeoutMs || 120_000 })
}

/** Normalisasi video (encode ulang: HEVC/libx265 fallback x264, max 700 px, fps 30, CRF 22, AAC 144k) biar didukung WhatsApp. */
export async function normalisasiVideo(buffer, opts = {}) {
    return konversi('convert.normalize', { buffer }, opts)
}

/** Upload buffer lalu kirim sebagai satu field proto mentah (mis. `imageMessage`). */
async function kirimProtoUpload(msg, buffer, { uploadType, mimetype, protoKey, fields = {} }) {
    if (!buffer?.length) throw new Error('buffer hasil konversi kosong')
    const up = await uploadMedia(msg.client, buffer, { type: uploadType, mimetype })
    const isi = fieldMedia(up, { mimetype, ...fields })
    await msg.client.message.send(msg.from, { [protoKey]: isi }, msg.opsiReply())
    return isi
}

/** Kirim sebagai FOTO (imageMessage) — PNG hasil decode stiker / frame video. */
export async function kirimFoto(msg, buffer, { mimetype = 'image/png', caption = '', lebar, tinggi, thumb } = {}) {
    // Log 534: thumbnail frame pertama (ffmpeg) biar preview tidak abu-abu.
    const jpegThumbnail = thumb || await buatThumbFrame(buffer).catch(() => undefined)
    return kirimProtoUpload(msg, buffer, {
        uploadType: 'image',
        mimetype,
        protoKey: 'imageMessage',
        fields: {
            width: lebar || undefined,
            height: tinggi || undefined,
            caption,
            ...(jpegThumbnail ? { jpegThumbnail } : {})
        }
    })
}

/** Kirim sebagai AUDIO (audioMessage, ptt=false) — MP3 hasil ekstrak ffmpeg. */
export async function kirimAudio(msg, buffer, { mimetype = 'audio/mpeg', detik = 1 } = {}) {
    return kirimProtoUpload(msg, buffer, {
        uploadType: 'audio',
        mimetype,
        protoKey: 'audioMessage',
        fields: { ptt: false, seconds: Math.max(1, Math.round(detik || 1)) }
    })
}

/** Kirim sebagai VIDEO (videoMessage, MP4). gifPlayback=true → autoplay loop gaya GIF WA. */
export async function kirimVideo(msg, buffer, {
    mimetype = 'video/mp4',
    detik = 1,
    lebar,
    tinggi,
    caption = '',
    thumb,
    gifPlayback = false,
    batas = BATAS.video
} = {}) {
    // Log 534: kalau pemanggil tidak memberi thumb, ambil frame pertama via ffmpeg.
    const jpegThumbnail = thumb || await buatThumbFrame(buffer).catch(() => undefined)
    return kirimProtoUpload(msg, buffer, {
        uploadType: gifPlayback ? 'gif' : 'video',
        mimetype,
        protoKey: 'videoMessage',
        fields: {
            seconds: Math.max(1, Math.round(detik || 1)),
            width: lebar || undefined,
            height: tinggi || undefined,
            caption,
            gifPlayback: !!gifPlayback,
            ...(jpegThumbnail ? { jpegThumbnail } : {})
        }
    })
}

/**
 * Kecilkan video sampai muat batas WA (default `BATAS.video`).
 *
 * Kenapa perlu: downloader (mis. TikTok) mengunduh file apa adanya — video
 * 20MB+ bisa lolos dari scraper tapi WA menolak upload-nya, gejalanya
 * "downloader rusak". Di sini file dikecilkan bertahap (720p, lalu CRF naik)
 * sampai di bawah batas.
 *
 * @param {Buffer} buffer video asli (mp4)
 * @param {{batas?: number, sisiMaks?: number, ffmpegPath?: string}} [opsi]
 * @returns {Promise<{buffer: Buffer, dikompres: boolean, crf?: number}>}
 */
export async function kecilkanVideo(buffer, { batas = BATAS.video, sisiMaks = 720, ffmpegPath = null } = {}) {
    if (!buffer?.length) throw new Error('buffer video kosong')
    if (buffer.length <= batas) return { buffer, dikompres: false }

    const bin = ffmpegPath || (await import('ffmpeg-static')).default
    if (!bin) throw new Error('ffmpeg-static nggak ada, nggak bisa kompres video')

    const jalan = (crf) => new Promise((resolve, reject) => {
        const anak = spawn(bin, [
            '-hide_banner', '-loglevel', 'error',
            '-i', 'pipe:0',
            '-vf', `scale=-2:${sisiMaks}:force_original_aspect_ratio=decrease`,
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf),
            '-c:a', 'aac', '-b:a', '96k',
            '-movflags', 'frag_keyframe+empty_moov',
            '-f', 'mp4', 'pipe:1'
        ], { stdio: ['pipe', 'pipe', 'pipe'] })
        const keluar = []
        const galat = []
        anak.stdout.on('data', (d) => keluar.push(d))
        anak.stderr.on('data', (d) => galat.push(d))
        anak.on('error', reject)
        anak.on('close', (kode) => {
            const out = Buffer.concat(keluar)
            if (kode !== 0 || !out.length) {
                return reject(new Error(`ffmpeg kompres gagal (${kode}): ${Buffer.concat(galat).toString('utf8').trim().slice(0, 200)}`))
            }
            resolve(out)
        })
        anak.stdin.on('error', () => { /* EPIPE */ })
        anak.stdin.end(buffer)
    })

    // Tahap 1: CRF naik pelan-pelan di 720p. Tahap 2: kalau masih kegedean,
    // turunin sisi ke 480p (video panjang biasanya mentok di sini).
    for (const sisi of [sisiMaks, 480, 360]) {
        for (const crf of [28, 32, 36, 40]) {
            const hasil = await jalan(crf)
            if (hasil.length <= batas) {
                return { buffer: hasil, dikompres: true, crf, sisi }
            }
        }
    }

    throw new Error(`video masih ${(buffer.length / 1024 / 1024).toFixed(1)}MB setelah dikompres — batas ${(batas / 1024 / 1024).toFixed(0)}MB`)
}
