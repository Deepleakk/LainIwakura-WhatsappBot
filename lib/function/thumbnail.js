/**
 * thumbnail.js — frame pertama media (video/gambar) → JPEG `jpegThumbnail`,
 * plus konversi foto ke JPEG progressive + `scanLengths`/`scansSidecar`.
 *
 * Kenapa ada (Log 534, permintaan owner): video/foto yang dikirim tanpa
 * `jpegThumbnail` tampil abu-abu/ikon kamera di chat & album sebelum diunduh.
 * Semua jalur kirim wajib punya thumbnail dari ffmpeg (frame pertama, kecil
 * ~72 px ala WA).
 *
 * Kenapa progressive (permintaan owner berikutnya): foto baseline tanpa
 * `scanLengths` + `scansSidecar` tidak menampilkan preview buram (progressive)
 * di klien penerima — cuma jepret penuh setelah diunduh. Semua foto yang
 * dikirim lewat `client.message.upload(..., {type:'image'})` dikonversi ke
 * JPEG progressive sebelum upload (hook di clientExtender.js), lalu record
 * sidecar/dimensi/thumb dicatat per hasil upload. Saat konten dikirim,
 * `tempelThumbnailKonten(content, client)`:
 *   1. konten gaya zapo `{ type:'image', media: Buffer, ... }` → dikonversi
 *      jadi proto manual `{ imageMessage }` hasil upload sendiri supaya
 *      `scanLengths/scansSidecar/jpegThumbnail/width/height/mimetype` bisa
 *      ditempel (upload internal zapo tidak lewat hook `client.message.upload`).
 *   2. proto manual `{ imageMessage | videoMessage | ptvMessage }` (termasuk
 *      bersarang mis. album/status) → ditempeli sidecar + thumb dari record
 *      upload (kenal lewat fileSha256/url/directPath).
 *
 * Semua kegagalan fallback ke perilaku lama (thumbnail saja / bytes asli)
 * tanpa menggagalkan pengiriman.
 */
import { createHash } from 'node:crypto'
import { jalankanMedia } from './media-worker-pool.js'
import { logWarn } from '../handler/log.js'
import { fieldMedia } from './proto-media.js'
import { validasiProgressiveJpeg, hitungScansSidecar } from './progressive.js'

const MAX_CACHE = 160
const MAX_UPLOAD = 240
const MAX_RECORD = 160
const TIMEOUT_MS = 25_000

const cacheThumb = new Map()          // hash → Buffer (hanya hasil sukses)
const cacheSedang = new Map()         // hash → Promise<Buffer|undefined>
const petaUpload = new Map()          // kunci upload → Promise<Buffer|undefined> (thumb)
const petaRecord = new Map()          // kunci upload → record progressive image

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
 * Deteksi format gambar statis yang boleh di-encode ulang ke JPEG progressive.
 * GIF / WebP animasi / APNG dilewati supaya animasinya tidak hilang.
 */
function jenisGambarStatis(buf) {
    if (!buf || buf.length < 12) return null
    if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg'
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        if (buf.includes(Buffer.from('acTL'))) return null
        return 'png'
    }
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
        if (buf.includes(Buffer.from('ANIM')) || buf.includes(Buffer.from('ANMF'))) return null
        return 'webp'
    }
    return null
}

/**
 * Siapkan buffer gambar jadi JPEG progressive multi-scan yang lolos validasi
 * sidecar. Kalau input sudah JPEG progressive valid, buffer asli dipakai apa
 * adanya. Return null kalau tidak perlu/tidak bisa dikonversi (GIF animasi,
 * gambar aneh, sharp gagal) — pemanggil pakai jalur lama.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} media
 * @returns {Promise<{buffer:Buffer,width:number,height:number,mimetype:string,sudahProgressive:boolean}|null>}
 */
export async function siapkanGambarProgressive(media) {
    const buf = keBuffer(media)
    if (!buf?.length) return null
    const jenis = jenisGambarStatis(buf)
    if (!jenis) return null

    if (jenis === 'jpeg') {
        const info = validasiProgressiveJpeg(buf)
        if (info) {
            return {
                buffer: buf, width: info.width, height: info.height,
                mimetype: 'image/jpeg', sudahProgressive: true,
            }
        }
    }

    try {
        const hasil = await jalankanMedia('sharp.jpegProgressive', { buffer: buf, quality: 88 }, { timeoutMs: TIMEOUT_MS })
        const keluar = keBuffer(hasil?.buffer)
        if (!keluar?.length) return null
        const info = validasiProgressiveJpeg(keluar)
        if (!info) {
            logWarn('thumbnail', 'jpegProgressive ditolak parser progressive — pakai gambar asli')
            return null
        }
        return {
            buffer: keluar,
            width: Number(hasil?.width) || info.width,
            height: Number(hasil?.height) || info.height,
            mimetype: 'image/jpeg',
            sudahProgressive: false,
        }
    } catch (err) {
        logWarn('thumbnail', `gagal encode JPEG progressive: ${String(err?.message || err).slice(0, 200)}`)
        return null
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
    // mediaKey paling spesifik: gambar sama yang diupload dua kali bersamaan
    // punya mediaKey beda → sidecar beda; jangan sampai lookup ketuker `sha:`
    const mk = hexBytes(obj.mediaKey)
    if (mk) kunci.push('mk:' + mk)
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
 * @returns {Promise<Buffer|undefined>|null}
 */
export function catatUploadThumb(uploaded, media, opts = {}) {
    try {
        const tipe = String(opts?.type || '').toLowerCase()
        if (!['image', 'video', 'ptv'].includes(tipe)) return null
        if (!uploaded) return null
        const buf = keBuffer(media)
        if (!buf?.length) return null
        const kunci = kunciDariUpload(uploaded)
        if (!kunci.length) return null
        const ada = ambilJanjiThumb(uploaded)
        if (ada) return ada
        const janji = buatThumbFrame(buf).catch(() => undefined)
        for (const k of kunci) simpanTerbatas(petaUpload, k, janji, MAX_UPLOAD)
        return janji
    } catch {
        return null // jangan ganggu upload
    }
}

/**
 * Catat record foto progressive (dimensi, mimetype, scanLengths, scansSidecar,
 * thumb) untuk hasil upload gambar. Dipanggil hook upload sesudah bytes
 * progressive benar-benar terunggah.
 *
 * @param {object} uploaded hasil client.message.upload (butuh mediaKey + kunci)
 * @param {Buffer|Uint8Array|ArrayBuffer} media buffer HASIL konversi progressive
 * @param {{ type?: string }} opts
 * @param {Promise<Buffer|undefined>|null} [janjiThumb] promise thumb yang sudah dibuat
 * @returns {object|null}
 */
export function catatUploadProgressive(uploaded, media, opts = {}, janjiThumb = null) {
    try {
        const tipe = String(opts?.type || '').toLowerCase()
        if (tipe !== 'image' || !uploaded) return null
        const buf = keBuffer(media)
        if (!buf?.length || !uploaded.mediaKey) return null
        const side = hitungScansSidecar(buf, uploaded.mediaKey)
        if (!side) return null
        const kunci = kunciDariUpload(uploaded)
        if (!kunci.length) return null
        const thumb = janjiThumb || ambilJanjiThumb(uploaded) || buatThumbFrame(buf).catch(() => undefined)
        const record = {
            width: side.width,
            height: side.height,
            mimetype: 'image/jpeg',
            scanLengths: side.scanLengths,
            scansSidecar: side.scansSidecar,
            thumb,
        }
        for (const k of kunci) simpanTerbatas(petaRecord, k, record, MAX_RECORD)
        return record
    } catch {
        return null
    }
}

function ambilJanjiThumb(obj) {
    for (const k of kunciDariUpload(obj)) {
        const janji = petaUpload.get(k)
        if (janji) return janji
    }
    return null
}

/** Ambil record foto progressive berdasarkan hasil upload / field proto media. */
export function ambilRecordUpload(obj) {
    for (const k of kunciDariUpload(obj)) {
        const rec = petaRecord.get(k)
        if (rec) return rec
    }
    return null
}

const KUNCI_MEDIA_PROTO = new Set(['imageMessage', 'videoMessage', 'ptvMessage'])

/** Bangun proto imageMessage manual dari konten gaya zapo + hasil upload. */
async function bangunImageManual(content, uploaded, record) {
    const { type: _type, media: _media, fileLength: _fl, mimetype: _mime, messageContextInfo, ...rest } = content
    const thumbRecord = record?.thumb ? await record.thumb.catch(() => undefined) : undefined
    const thumb = thumbRecord || keBuffer(content.jpegThumbnail)
    const ekstra = {
        mimetype: record?.mimetype || 'image/jpeg',
    }
    if (record?.width || content.width) ekstra.width = record?.width || content.width
    if (record?.height || content.height) ekstra.height = record?.height || content.height
    if (thumb?.length) ekstra.jpegThumbnail = thumb
    if (record?.scanLengths?.length) ekstra.scanLengths = record.scanLengths
    if (record?.scansSidecar?.length) ekstra.scansSidecar = record.scansSidecar

    const keluar = {
        imageMessage: {
            ...rest,
            ...fieldMedia(uploaded, ekstra),
        },
    }
    if (messageContextInfo) keluar.messageContextInfo = messageContextInfo
    return keluar
}

/**
 * Tempel thumbnail + sidecar progressive ke konten media (langsung atau proto
 * manual, termasuk yang bersarang mis. album / groupStatusMessageV2 /
 * interactive header). Tidak pernah melempar error supaya pengiriman tidak
 * terganggu.
 *
 * @param {object} content
 * @param {object|null} [client] wajib untuk konversi typed image → proto manual
 */
export async function tempelThumbnailKonten(content, client = null) {
    if (!content || typeof content !== 'object' || ArrayBuffer.isView(content)) return content
    try {
        // gaya zapo: { type:'image'|'video'|'ptv', media: Buffer, ... }
        if (['image', 'video', 'ptv'].includes(content.type) && content.media) {
            if (content.type === 'image' && client && typeof client.message?.upload === 'function') {
                const buf = keBuffer(content.media)
                if (buf?.length) {
                    const konversi = await siapkanGambarProgressive(buf).catch(() => null)
                    if (konversi?.buffer?.length) {
                        try {
                            const up = await client.message.upload(konversi.buffer, { type: 'image', mimetype: 'image/jpeg' })
                            let record = ambilRecordUpload(up)
                            if (!record) {
                                // hook upload mungkin belum terpasang / terlewati
                                const side = hitungScansSidecar(konversi.buffer, up?.mediaKey)
                                const janji = buatThumbFrame(konversi.buffer).catch(() => undefined)
                                if (side) {
                                    record = {
                                        width: side.width, height: side.height,
                                        mimetype: 'image/jpeg',
                                        scanLengths: side.scanLengths,
                                        scansSidecar: side.scansSidecar,
                                        thumb: janji,
                                    }
                                    for (const k of kunciDariUpload(up)) simpanTerbatas(petaRecord, k, record, MAX_RECORD)
                                } else {
                                    record = {
                                        width: konversi.width, height: konversi.height,
                                        mimetype: konversi.mimetype || 'image/jpeg',
                                        thumb: janji,
                                    }
                                }
                            }
                            return await bangunImageManual(content, up, record)
                        } catch (err) {
                            logWarn('thumbnail', `konversi typed image gagal, fallback typed: ${String(err?.message || err).slice(0, 200)}`)
                        }
                    }
                }
            }
            // Log 547 lanjutan: video/ptv juga wajib punya thumbnail buram kecil
            // (~72 px) ala WA — timpa jpegThumbnail lama yang kegedean kalau
            // frame pertama berhasil di-encode; gagal encode → pakai yang ada.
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
                if (!isi || typeof isi !== 'object' || ArrayBuffer.isView(isi)) continue
                const record = k === 'imageMessage' ? ambilRecordUpload(isi) : null
                const janji = record?.thumb || ambilJanjiThumb(isi)
                const video = k === 'videoMessage' || k === 'ptvMessage'
                let thumb
                if (janji) thumb = await janji.catch(() => undefined)
                const perubahan = {}
                if (record) {
                    if (record.scanLengths?.length) perubahan.scanLengths = record.scanLengths
                    if (record.scansSidecar?.length) perubahan.scansSidecar = record.scansSidecar
                    if (record.mimetype) perubahan.mimetype = record.mimetype
                    if (record.width) perubahan.width = record.width
                    if (record.height) perubahan.height = record.height
                    if (thumb?.length) perubahan.jpegThumbnail = thumb
                } else if (thumb?.length && (video || !isi.jpegThumbnail)) {
                    // video/ptv: thumb 72px dari hook upload menggantikan
                    // jpegThumbnail lama yang bisa kegedean; image tanpa record
                    // hanya diisi kalau belum ada (jangan timpa thumb asli).
                    perubahan.jpegThumbnail = thumb
                }
                if (Object.keys(perubahan).length) {
                    if (hasil === pesan) hasil = { ...pesan }
                    hasil[k] = { ...isi, ...perubahan }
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
    petaRecord.clear()
}

export default { buatThumbFrame, tempelThumbnailKonten, catatUploadThumb, catatUploadProgressive, ambilRecordUpload, siapkanGambarProgressive, bersihkanCacheThumb }
