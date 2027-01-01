/**
 * sw-split.js — mesin buat .swbot: potong video status + ekstrak frame + jeda.
 *
 * Kenapa: status WA punya batas durasi (±1:30). Video user kadang 2 menit+.
 *
 * Mode (dari argumen `.swbot <caption> | split ...`):
 *  • (tanpa split)      → kalau video > batas, DIPOTONG di batas (1 upload,
 *                         sisanya dibuang). Ini default, bukan multi-part.
 *  • `| split`          → dipotong per 1:30 (batas) → semua bagian dikirim berurutan.
 *  • `| split 30s`      → dipotong per 30 detik → semua bagian dikirim berurutan.
 *  • `| split frame`    → tiap frame jadi FOTO, semua dikirim berurutan,
 *                         frame dobel otomatis di-skip (perceptual hash).
 *  • `| split frame 2fps` → ambil frame 2 per detik (default 1 fps — hemat).
 *
 * ⚠️ "frame semuanya" secara literal = 30fps × 120s = 3600 upload → mustahil
 * (berat, kena rate limit, status kebanjiran). Jadi default 1 fps + dedupe +
 * cap SwbotFrameMax; naikin fps kalau memang butuh lebih rapat.
 *
 * Jeda upload: delayMs(min,max) → 3–5 detik acak antar-upload (rate limit).
 */
import crypto from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile, readFile, unlink, mkdir, readdir, rm } from 'node:fs/promises'
import ffmpeg from 'fluent-ffmpeg'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from '@ffprobe-installer/ffprobe'
import { parseWarna } from './sw-color.js'
import { logError } from "./log.js"

ffmpeg.setFfmpegPath(ffmpegStatic)
ffmpeg.setFfprobePath(ffprobeStatic.path ?? ffprobeStatic)

/** batas durasi status WA (detik) — dipakai kalau ga dikasih argumen */
export const STATUS_LIMIT_SECONDS = 90

const rnd = () => crypto.randomBytes(5).toString('hex')

/**
 * Jeda acak antar-upload (rate limit). Default 3–5 detik.
 * @returns {number} milidetik
 */
export function delayMs(min = 3000, max = 5000, rand = Math.random) {
    const a = Math.max(0, Number(min) || 0)
    const b = Math.max(a, Number(max) || a)
    const t = a + rand() * (b - a)
    return Math.round(t)
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** '30' '30s' '1.5m' '1m30s' '2 menit' → detik (0 kalau ga kebaca) */
export function parseTime(str) {
    const s = String(str ?? '').trim().toLowerCase()
    if (!s) return 0
    if (/^\d+(\.\d+)?$/.test(s)) return Number(s)
    let total = 0, hit = false
    const re = /(\d+(?:\.\d+)?)\s*(detik|sec|secs|s|menit|min|mins|m|jam|h)?/g
    let m
    while ((m = re.exec(s))) {
        if (!m[1]) continue
        const n = Number(m[1])
        const unit = m[2] ?? ''
        const mult = /^(jam|h)$/.test(unit) ? 3600 : /^(menit|min|mins|m)$/.test(unit) ? 60 : 1
        total += n * mult
        hit = true
    }
    return hit ? Math.round(total) : 0
}

/**
 * Parse teks argumen swbot → caption + mode split.
 * @param {string[]|string} args
 * @returns {{caption:string, mode:'none'|'limit'|'time'|'frame', seconds:number, fps:number}}
 */
export function parseSwArgs(args) {
    let text = Array.isArray(args) ? args.join(' ') : String(args ?? '')
    // warna (`.swbot teks | #ff0000`) boleh nempel SEBELUM/SESUDAH `| split`.
    // Pisahin dulu biar `split` yang terakhir ga "makan" kode warnanya.
    let color = null
    // cari token warna di segmen `| x` mana pun (urutan `#ff0000` vs `split` bebas)
    const reWarna = /\|\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}|[a-zA-Z]+)(?=\s*\||\s*$)/g
    let hit = null
    for (const m of text.matchAll(reWarna)) {
        const cek = parseWarna(m[1])
        if (cek.ok) { hit = { index: m.index, len: m[0].length, hex: cek.hex }; break }
    }
    if (hit) {
        color = hit.hex
        const sisaTeks = (text.slice(0, hit.index) + text.slice(hit.index + hit.len)).trim()
        text = sisaTeks.replace(/\s*\|\s*\|\s*/g, ' | ').trim()
    }
    const m = text.match(/\|\s*split\b(.*)$/i)
    if (!m) return { caption: text.trim(), mode: 'none', seconds: 0, fps: 0, dedupe: false, color }

    const caption = text.slice(0, m.index).trim()
    const sisa = String(m[1] ?? '').trim().toLowerCase()
    if (!sisa) return { caption, mode: 'limit', seconds: STATUS_LIMIT_SECONDS, fps: 0, dedupe: false, color }

    if (/^frame/.test(sisa)) {
        const arg = sisa.replace(/^frame/, '').trim()
        const num = Number((arg.match(/(\d+(?:\.\d+)?)\s*(?:fps|\/s)?/) ?? [])[1])
        // cap 60 fps (dulu 10 → user ketik 20fps malah jadi 10: 'kok kedetect 10fps')
        const fps = Number.isFinite(num) && num > 0 ? Math.min(num, 60) : 1
        // dedupe OPT-IN: default SEMUA frame dikirim (permintaan user: "seluruh frame
        // masuk ke sw"). Dulu dedupe selalu jalan pakai hash 8x8 → video gerakannya
        // dikit (rekaman layar / slide / scroll chat) keanggap sama semua → jadi 1 foto.
        const dedupe = /\b(dedupe|skip|dobel)\b/.test(arg)
        return { caption, mode: 'frame', seconds: 0, fps, dedupe, color }
    }

    const sec = parseTime(sisa)
    if (!sec) return { caption, mode: 'limit', seconds: STATUS_LIMIT_SECONDS, fps: 0, dedupe: false, color }
    return { caption, mode: 'time', seconds: Math.max(2, Math.min(sec, STATUS_LIMIT_SECONDS)), fps: 0, dedupe: false, color }
}

/** rencana potongan: total 200s, chunk 30 → [{start:0,end:30},...] */
export function planChunks(totalSeconds, chunkSeconds) {
    const total = Math.max(0, Number(totalSeconds) || 0)
    const chunk = Math.max(1, Number(chunkSeconds) || STATUS_LIMIT_SECONDS)
    const out = []
    for (let start = 0; start < total; start += chunk) {
        const end = Math.min(start + chunk, total)
        out.push({ start, end, seconds: Math.round((end - start) * 100) / 100 })
    }
    return out
}

/** durasi video (detik) */
export function probeVideo(buffer) {
    const id = rnd()
    const p = join(tmpdir(), `swsplit-probe-${id}`)
    return writeFile(p, buffer)
        .then(() => new Promise((resolve) => {
            ffmpeg.ffprobe(p, (err, data) => {
                unlink(p).catch(() => {})
                const sec = Number(data?.format?.duration)
                resolve(Number.isFinite(sec) && sec > 0 ? sec : 0)
            })
        }))
        .catch(() => 0)
}

/** jalanin ffmpeg (satu output), balikin buffer hasil */
function jalankanFfmpeg(inputPath, konfigurasi, outExt = '.mp4') {
    const outPath = join(tmpdir(), `swsplit-out-${rnd()}${outExt}`)
    return new Promise((resolve, reject) => {
        const cmd = ffmpeg(inputPath)
        konfigurasi(cmd)
        cmd
            .save(outPath)
            .on('end', () => readFile(outPath).then((b) => { unlink(outPath).catch(() => {}); resolve(b) }, reject))
            .on('error', (err) => { unlink(outPath).catch(() => {}); reject(err) })
    })
}

const opsiEncode = (cmd) => cmd
    .videoCodec('libx264')
    .audioCodec('aac')
    .outputOptions(['-preset', 'veryfast', '-crf', '28', '-movflags', '+faststart', '-pix_fmt', 'yuv420p'])

/** potong video jadi SATU bagian mulai 0 selama `seconds` detik */
export async function trimVideo(buffer, seconds) {
    const id = rnd()
    const inPath = join(tmpdir(), `swsplit-in-${id}.mp4`)
    await writeFile(inPath, buffer)
    try {
        // coba copy dulu (cepet). hasilnya DIVALIDASI: kalau durasi aneh
        // (kepotong di keyframe / kosong) → re-encode biar pas.
        const cepet = await jalankanFfmpeg(inPath, (cmd) => cmd
            .duration(seconds)
            .outputOptions(['-c', 'copy', '-movflags', '+faststart']), '.mp4').catch(() => null)
        if (cepet && cepet.length > 1024) {
            const d = await probeVideo(cepet)
            if (d > 0 && d <= seconds + 1.5) return cepet
        }
        return await jalankanFfmpeg(inPath, (cmd) => { opsiEncode(cmd.duration(seconds)) }, '.mp4')
    } finally {
        unlink(inPath).catch(() => {})
    }
}

/**
 * Potong video jadi banyak bagian.
 *
 * CATATAN: dulu coba `-f segment` (1 pass) tapi segment muxer motong di
 * KEYFRAME dan di video uji hasilnya selalu 4s+1s (ga sesuai segment_time),
 * jadi sekarang POTONG PER BAGIAN pakai -ss/-t + re-encode → akurat & simpel.
 * Buat video 2 menit dengan chunk 30s cuma 4 pass, cukup cepat.
 *
 * @returns {Promise<Buffer[]>} potongan berurutan
 */
export async function splitVideo(buffer, chunkSeconds) {
    const total = await probeVideo(buffer)
    if (!total) throw new Error('Durasi video ga kebaca — coba video lain.')
    const chunk = Math.max(2, Math.round(Number(chunkSeconds) || STATUS_LIMIT_SECONDS))
    const rencana = planChunks(total, chunk)
    if (rencana.length <= 1) return [buffer]

    const id = rnd()
    const inPath = join(tmpdir(), `swsplit-in-${id}.mp4`)
    await writeFile(inPath, buffer)
    const hasil = []
    try {
        for (const p of rencana) {
            try {
                const b = await jalankanFfmpeg(inPath, (cmd) => {
                    cmd.seekInput(p.start).duration(p.seconds + 0.05)
                    opsiEncode(cmd)
                }, '.mp4')
                if (b && b.length > 1024) hasil.push(b)
            } catch (err) {
                logError('[swsplit] potong gagal', JSON.stringify(p), err?.message ?? err)
            }
        }
    } finally {
        unlink(inPath).catch(() => {})
    }
    return hasil
}

/**
 * Ekstrak frame jadi JPEG (fps tertentu).
 * @returns {Promise<{buffer:Buffer, ts:number}[]>}
 */
export async function extractFrames(buffer, { fps = 1, max = 60 } = {}) {
    const id = rnd()
    const dir = join(tmpdir(), `swsplit-fr-${id}`)
    const inPath = join(dir, 'in.mp4')
    await mkdir(dir, { recursive: true })
    await writeFile(inPath, buffer)
    try {
        const sample = Math.max(0.1, Math.min(Number(fps) || 1, 60))
        await new Promise((resolve, reject) => {
            ffmpeg(inPath)
                .videoFilters(`fps=${sample}`)
                .outputOptions(['-q:v', '3'])
                .save(join(dir, 'f-%05d.jpg'))
                .on('end', resolve)
                .on('error', reject)
        })
        const files = (await readdir(dir)).filter((f) => f.startsWith('f-') && f.endsWith('.jpg')).sort()
        const frames = []
        for (const f of files) frames.push({ buffer: await readFile(join(dir, f)), ts: frames.length / sample })

        // cap: kalau kebanyakan, ambil merata (biar ga kebanjiran status)
        if (frames.length > max) {
            const step = frames.length / max
            const dipilih = []
            for (let i = 0; i < max; i++) dipilih.push(frames[Math.floor(i * step)])
            return { frames: dipilih, total: frames.length, dipotong: true }
        }
        return { frames, total: frames.length, dipotong: false }
    } finally {
        rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}

/** hash persepsi sederhana 8x8 grayscale (bit string 64 bit) */
async function ahash(buffer) {
    try {
        const sharp = (await import('sharp')).default
        const raw = await sharp(buffer).resize(16, 16, { fit: 'fill' }).grayscale().raw().toBuffer()
        const rata2 = raw.reduce((a, b) => a + b, 0) / raw.length
        return Array.from(raw).map((v) => (v >= rata2 ? '1' : '0')).join('')
    } catch {
        return crypto.createHash('md5').update(buffer).digest('hex')
    }
}

function jarakHamming(a, b) {
    if (a.length !== b.length) return Infinity
    let d = 0
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++
    return d
}

/**
 * Buang frame dobel (perceptual hash). Cocok buat video statis / gerakan dikit.
 * @param {{buffer:Buffer}[]} frames
 * @param {number} threshold maksimal beda bit (default 6 dari 256; makin kecil makin ketat)
 */
export async function dedupeFrames(frames, threshold = 6) {
    const out = []
    let terakhir = null
    for (const f of frames ?? []) {
        const h = await ahash(f.buffer)
        if (terakhir && jarakHamming(terakhir, h) <= threshold) continue
        out.push(f)
        terakhir = h
    }
    return out
}
