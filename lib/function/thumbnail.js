/**
 * thumbnail.js — frame pertama media (video/gambar) → JPEG `jpegThumbnail`.
 *
 * Kenapa ada (Log 534, permintaan owner): video/foto yang dikirim tanpa
 * `jpegThumbnail` tampil abu-abu/ikon kamera di chat & album sebelum diunduh.
 * Semua jalur kirim wajib punya thumbnail dari ffmpeg (frame pertama).
 *
 * Alur:
 *  - Encode ffmpeg di proses anak (`convert.thumb` di jobs/convert.js).
 *  - Gagal / timeout / buffer aneh → `undefined` (pengiriman tetap jalan
 *    tanpa thumbnail, command jangan sampai gagal hanya karena thumbnail).
 *  - Cache LRU kecil per hash buffer + dedupe promise: album & retry tidak
 *    meng-encode ulang frame yang sama.
 *
 * Dipakai dua pintu:
 *  1. `tempelThumbnailKonten(content)` — dipanggil hook client.message.send
 *     (dan status.send) di clientExtender.js:
 *       • konten gaya zapo `{ type:'image'|'video'|'ptv', media: Buffer }`
 *         → tempel `jpegThumbnail` langsung sebelum dikirim.
 *       • proto manual `{ imageMessage | videoMessage | ptvMessage }` yang
 *         sudah diunggah lewat client.message.upload → ambil thumbnail yang
 *         dicatat `catatUploadThumb()` berdasarkan fileSha256/url.
 *  2. `buatThumbFrame(buffer)` — dipanggil langsung helper kirim
 *     (convert-media.js, kirim-gambar.js) kalau mau eksplisit.
 */
import { createHash } from 'node:crypto'
import { jalankanMedia } from './media-worker-pool.js'
import { logWarn } from '../handler/log.js'

const MAX_CACHE = 160
const MAX_UPLOAD = 240
const TIMEOUT_MS = 25_000

const cacheThumb = new Map()          // hash → Buffer (hanya hasil sukses)
const cacheSedang = new Map()         // hash → Promise<Buffer|undefined>
const petaUpload = new Map()          // kunci upload → Promise<Buffer|undefined>

const keBuffer = (v) => {
    if (Buffer.isBuffer(v)) return v
    if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength)
    if (v instanceof ArrayBuffer) return Buffer.from(v)
    return null
}

function simpanTerbatas(map, kunci, nilai, batas) {
    if (map.has(kunci)) map.delete(kunci)
    map.set(kunci, nilai)
    while (map.size > batas) {
        const tertua = map.keys().next().value
        if (tertua === undefined) break
        map.delete(tertua)
    }
}

function hashBuffer(buf) {
    try {
        return createHash('sha1').update(buf).digest('hex')
    } catch {
        return ''
    }
}

/**
 * Ambil frame pertama buffer media sebagai JPEG (Buffer), atau undefined
 * kalau ffmpeg gagal / buffer tidak didukung.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} media
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<Buffer|undefined>}
 */
export async function buatThumbFrame(media, { timeoutMs = TIMEOUT_MS } = {}) {
    const buf = keBuffer(media)
    if (!buf?.length) return undefined

    const kunci = hashBuffer(buf)
    if (!kunci) return undefined
    if (cacheThumb.has(kunci)) return cacheThumb.get(kunci) || undefined
    if (cacheSedang.has(kunci)) return cacheSedang.get(kunci)

    const kerja = (async () => {
        try {
            const hasil = await jalankanMedia('convert.thumb', { buffer: buf }, { timeoutMs })
            const thumb = keBuffer(hasil?.buffer)
            if (thumb?.length) {
                if (thumb.length > 16 * 1024) {
                    logWarn('thumbnail', `jpegThumbnail ${thumb.length} byte > 16 KB — WA bisa tidak menampilkan preview`)
                }
                simpanTerbatas(cacheThumb, kunci, thumb, MAX_CACHE)
                return thumb
            }
            logWarn('thumbnail', 'convert.thumb selesai tanpa buffer thumbnail')
        } catch (err) {
            // Jangan gagalkan kirim: tanpa thumbnail lebih baik daripada gagal.
            // Log SEMUA kegagalan (termasuk transient) biar ketahuan di log HP.
            // Sengaja TIDAK negative-cache: kegagalan pertama (worker belum
            // siap / ffmpeg belum ketemu) tidak boleh membuat media itu selamanya
            // tanpa thumbnail sampai restart.
            const pesan = String(err?.message || err || '')
            const transient = /job tidak dikenal|timeout|ETIMEDOUT|EOP|EPOOL|EWORKER|EPIPE|ECONNRESET/i.test(pesan)
            logWarn('thumbnail', `gagal buat frame pertama${transient ? ' (transient, akan dicoba lagi)' : ''}: ${pesan.slice(0, 200)}`)
        }
        return undefined
    })()

    cacheSedang.set(kunci, kerja)
    try {
        return await kerja
    } finally {
        cacheSedang.delete(kunci)
    }
}

const hexBytes = (v) => {
    if (!v) return ''
    if (Buffer.isBuffer(v)) return v.toString('hex')
    if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex')
    if (typeof v === 'string') return v
    if (v && typeof v === 'object') {
        try { return Buffer.from(Object.values(v)).toString('hex') } catch { return '' }
    }
    return ''
}

function kunciDariUpload(obj) {
    if (!obj || typeof obj !== 'object') return []
    const kunci = []
    const sha = hexBytes(obj.fileSha256)
    if (sha) kunci.push('sha:' + sha)
    if (obj.directPath) kunci.push('dp:' + obj.directPath)
    if (obj.url) kunci.push('url:' + obj.url)
    return kunci
}

/**
 * Dicatat setelah `client.message.upload()` selesai: mulai encode thumbnail
 * di latar (promise disimpan), supaya saat proto imageMessage/videoMessage
 * dikirim lewat send, `jpegThumbnail` sudah siap ditempel.
 *
 * @param {object} uploaded hasil client.message.upload
 * @param {Buffer|Uint8Array|ArrayBuffer} media buffer yang diunggah
 * @param {{ type?: string }} [opts] opsi upload (type: image/video/ptv)
 */
export function catatUploadThumb(uploaded, media, opts = {}) {
    try {
        const tipe = String(opts?.type || '').toLowerCase()
        if (!['image', 'video', 'ptv'].includes(tipe)) return
        if (!uploaded || uploaded.jpegThumbnail) return
        const buf = keBuffer(media)
        if (!buf?.length) return
        const kunci = kunciDariUpload(uploaded)
        if (!kunci.length) return
        if (kunci.some((k) => petaUpload.has(k))) return
        const janji = buatThumbFrame(buf).catch(() => undefined)
        for (const k of kunci) simpanTerbatas(petaUpload, k, janji, MAX_UPLOAD)
    } catch { /* jangan ganggu upload */ }
}

function ambilJanjiThumb(obj) {
    for (const k of kunciDariUpload(obj)) {
        const janji = petaUpload.get(k)
        if (janji) return janji
    }
    return null
}

const KUNCI_MEDIA_PROTO = new Set(['imageMessage', 'videoMessage', 'ptvMessage'])

/**
 * Tempel `jpegThumbnail` ke konten media (langsung atau proto manual,
 * termasuk yang bersarang mis. album / groupStatusMessageV2 / interactive header).
 * Tidak pernah melempar error supaya pengiriman tidak terganggu.
 */
export async function tempelThumbnailKonten(content) {
    if (!content || typeof content !== 'object' || ArrayBuffer.isView(content)) return content
    try {
        // gaya zapo: { type:'image'|'video'|'ptv', media: Buffer, ... }
        if (['image', 'video', 'ptv'].includes(content.type) && content.media && !content.jpegThumbnail) {
            const thumb = await buatThumbFrame(content.media)
            if (thumb) return { ...content, jpegThumbnail: thumb }
            return content
        }
        // proto manual (boleh bersarang): cari imageMessage/videoMessage/ptvMessage
        const dilihat = new WeakSet()
        const isiThumb = async (pesan) => {
            if (!pesan || typeof pesan !== 'object' || ArrayBuffer.isView(pesan)) return pesan
            let hasil = pesan
            for (const k of KUNCI_MEDIA_PROTO) {
                const isi = pesan[k]
                if (!isi || typeof isi !== 'object' || ArrayBuffer.isView(isi) || isi.jpegThumbnail) continue
                const janji = ambilJanjiThumb(isi)
                if (!janji) continue
                const thumb = await janji.catch(() => undefined)
                if (thumb?.length) {
                    if (hasil === pesan) hasil = { ...pesan }
                    hasil[k] = { ...isi, jpegThumbnail: thumb }
                }
            }
            return hasil
        }
        const jelajah = async (nilai, kedalaman = 0) => {
            if (!nilai || typeof nilai !== 'object' || ArrayBuffer.isView(nilai)) return nilai
            if (kedalaman > 8 || dilihat.has(nilai)) return nilai
            dilihat.add(nilai)
            if (Array.isArray(nilai)) {
                let berubah = false
                const arr = []
                for (const item of nilai) {
                    const baru = await jelajah(item, kedalaman + 1)
                    if (baru !== item) berubah = true
                    arr.push(baru)
                }
                return berubah ? arr : nilai
            }
            let hasil = await isiThumb(nilai)
            for (const k of Object.keys(hasil)) {
                const v = hasil[k]
                if (!v || typeof v !== 'object' || ArrayBuffer.isView(v)) continue
                // key media proto sudah ditangani isiThumb
                if (KUNCI_MEDIA_PROTO.has(k)) continue
                const baru = await jelajah(v, kedalaman + 1)
                if (baru !== v) {
                    if (hasil === nilai) hasil = { ...hasil }
                    hasil[k] = baru
                }
            }
            return hasil
        }
        return await jelajah(content)
    } catch {
        return content
    }
}

/** Bersihin cache (buat test / debug). */
export function bersihkanCacheThumb() {
    cacheThumb.clear()
    cacheSedang.clear()
    petaUpload.clear()
}

export default { buatThumbFrame, tempelThumbnailKonten, catatUploadThumb, bersihkanCacheThumb }
