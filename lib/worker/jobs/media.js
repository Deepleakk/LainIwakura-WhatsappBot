/**
 * jobs/media.js — job media generik (echo/sharp/canvas) buat child process pool.
 *
 * Dipecah dari jobs/index.js biar tiap domain punya file sendiri: gelombang
 * migrasi berikutnya tinggal nambah file baru (mis. jobs/video.js) tanpa
 * berebut satu file. Lihat jobs/index.js buat cara agregasinya.
 *
 * ATURAN: modul berat (sharp, @napi-rs/canvas) JANGAN di-import di top-level —
 * import lazy di dalam handler, biar anak bisa start dalam hitungan ms dan cuma
 * nahan lib yang beneran dipakai.
 */
import { threadId } from 'node:worker_threads'

/** cache import — dipanggil berkali-kali cuma bayar sekali per anak */
let sharpSiap = null
let canvasSiap = null

function muatSharp() {
    if (!sharpSiap) {
        sharpSiap = import('sharp')
            .then(({ default: sharp }) => {
                // libvips nahan buffer hasil resize di cache-nya; di anak satu job
                // langsung dibalas, jadi cache ga ada gunanya.
                try { sharp.cache(false) } catch { /* versi lama */ }
                try { sharp.concurrency(1) } catch { /* noop */ }
                return sharp
            })
            .catch((err) => { sharpSiap = null; throw err }) // gagal → bisa dicoba lagi
    }
    return sharpSiap
}

function muatCanvas() {
    if (!canvasSiap) {
        canvasSiap = import('@napi-rs/canvas').catch((err) => { canvasSiap = null; throw err })
    }
    return canvasSiap
}

/** terima Buffer/Uint8Array/ArrayBuffer → Buffer (buat API sharp) */
function keBuffer(nilai) {
    if (Buffer.isBuffer(nilai)) return nilai
    if (nilai instanceof Uint8Array) return Buffer.from(nilai.buffer, nilai.byteOffset, nilai.byteLength)
    if (nilai instanceof ArrayBuffer) return Buffer.from(nilai)
    throw new TypeError('payload.buffer harus Buffer/Uint8Array/ArrayBuffer')
}

export const JOBS_MEDIA = {
    /** echo — buat cek round-trip anak masih sehat */
    async ping(payload, ctx) {
        return { pong: true, echo: payload ?? null, op: ctx?.op ?? 'ping', threadId, pid: process.pid }
    },

    /** jeda — helper tes (timeout/FIFO). payload: { ms } */
    async tidur(payload = {}) {
        const ms = Math.max(0, Number(payload.ms) || 0)
        await new Promise((r) => setTimeout(r, ms))
        return { tidurMs: ms }
    },

    /** _crash — helper tes crash handling: matiin PROSES anak (parent ga kena) */
    async _crash(payload = {}) {
        process.exit(Number(payload.code) || 7)
    },

    /**
     * panas — prewarm: muat lib berat (sharp/libvips + canvas/Skia) di DALAM anak,
     * jadi job pertama sesudahnya tidak bayar cold start ~5-7 dtk.
     *
     * OPSIONAL: cuma dipanggil kalau `MEDIA_PREWARM=full`. Biayanya anak nahan
     * ~54 MB selama nganggur (sampai idle-kill pool), jadi default-nya MATI —
     * prioritas proyek ini hemat memori. payload { lib?: 'sharp'|'canvas'|'all' }
     */
    async panas(payload = {}) {
        const lib = String(payload.lib || 'all')
        const t0 = Date.now()
        const hasil = { lib, sharp: false, canvas: false }
        if (lib === 'sharp' || lib === 'all') {
            await muatSharp()
            hasil.sharp = true
        }
        if (lib === 'canvas' || lib === 'all') {
            await muatCanvas()
            hasil.canvas = true
        }
        hasil.ms = Date.now() - t0
        return hasil
    },

    /** sharp.png — payload { buffer, width?, height? } → Buffer PNG */
    async 'sharp.png'(payload = {}) {
        const sharp = await muatSharp()
        let img = sharp(keBuffer(payload.buffer))
        const w = payload.width ? Number(payload.width) : null
        const h = payload.height ? Number(payload.height) : null
        if (w || h) img = img.resize(w, h, { fit: payload.fit || 'inside' })
        return img.png().toBuffer()
    },

    /** sharp.webp — payload { buffer, quality? } → Buffer WebP (stiker) */
    async 'sharp.webp'(payload = {}) {
        const sharp = await muatSharp()
        const quality = Number.isFinite(Number(payload.quality)) ? Number(payload.quality) : 80
        return sharp(keBuffer(payload.buffer)).webp({ quality }).toBuffer()
    },

    /** canvas.png — payload { width, height, bg?, teks? } → Buffer PNG */
    async 'canvas.png'(payload = {}) {
        const { createCanvas } = await muatCanvas()
        const width = Math.max(1, Math.floor(Number(payload.width) || 300))
        const height = Math.max(1, Math.floor(Number(payload.height) || 300))
        const canvas = createCanvas(width, height)
        const ctx2d = canvas.getContext('2d')
        ctx2d.fillStyle = payload.bg || '#ffffff'
        ctx2d.fillRect(0, 0, width, height)
        if (payload.teks) {
            ctx2d.fillStyle = payload.warna || '#000000'
            ctx2d.font = `${Math.max(8, Math.floor(height / 5))}px sans-serif`
            ctx2d.textAlign = 'center'
            ctx2d.textBaseline = 'middle'
            ctx2d.fillText(String(payload.teks), width / 2, height / 2)
        }
        return canvas.toBuffer('image/png')
    },
}

export default JOBS_MEDIA
