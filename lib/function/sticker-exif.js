/**
 * sticker-exif.js — baca / tulis WATERMARK sticker (EXIF `sticker-pack-name` &
 * `sticker-pack-publisher`) LANGSUNG di file WEBP, TANPA re-encode.
 *
 * Kenapa ga lewat wa-sticker-formatter? Formatter itu SELALU encode ulang
 * (sharp → webp), jadi: (a) kualitas turun tiap ganti watermark, (b) frame
 * animasi berisiko berubah/ilang. node-webpmux cuma nempel/ganti chunk EXIF,
 * frame & kualitas asli tetep sama persis.
 *
 * Format EXIF sticker WA (sama kayak yg dipakai wa-sticker-formatter):
 *   22 byte header TIFF "II*\0 ... AW" + JSON:
 *   { "sticker-pack-id", "sticker-pack-name", "sticker-pack-publisher", emojis }
 */
import { randomBytes } from 'node:crypto'
import webpmux from 'node-webpmux'

// node-webpmux itu CJS — named export ga kebaca ESM, ambil dari default-nya
const { Image } = webpmux

// header EXIF stiker WA (22 byte) — byte terakhir = panjang JSON (di-patch)
const EXIF_HEADER = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00,
    0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00
])
export const PANJANG_HEADER_EXIF = EXIF_HEADER.length

export function idStickerAcak() {
    return randomBytes(16).toString('hex')
}

/** bikin buffer EXIF dari metadata */
export function bangunExifSticker({ packname = '', author = '', id, emojis = [] } = {}) {
    const data = JSON.stringify({
        'sticker-pack-id': id || idStickerAcak(),
        'sticker-pack-name': String(packname ?? ''),
        'sticker-pack-publisher': String(author ?? ''),
        emojis: Array.isArray(emojis) ? emojis : []
    })
    const isi = Buffer.from(data, 'utf8')
    const exif = Buffer.concat([EXIF_HEADER, isi])
    exif.writeUIntLE(isi.length, 14, 4)
    return exif
}

/** parse buffer EXIF mentah → metadata (tahan header ada/ga ada, JSON rusak) */
export function parseExifSticker(exif) {
    const kosong = { packname: '', author: '', id: '', emojis: [] }
    if (!exif || !exif.length) return kosong
    const buf = Buffer.isBuffer(exif) ? exif : Buffer.from(exif)
    // ambil dari '{' pertama (header TIFF bisa ada / ga ada)
    const mulai = buf.indexOf(0x7b) // '{'
    if (mulai < 0) return kosong
    try {
        const j = JSON.parse(buf.subarray(mulai).toString('utf8'))
        return {
            packname: String(j['sticker-pack-name'] ?? ''),
            author: String(j['sticker-pack-publisher'] ?? ''),
            id: String(j['sticker-pack-id'] ?? ''),
            emojis: Array.isArray(j.emojis) ? j.emojis : []
        }
    } catch {
        return kosong
    }
}

/** baca watermark dari buffer sticker webp */
export async function bacaWatermarkSticker(buffer) {
    const img = new Image()
    await img.load(buffer)
    const meta = parseExifSticker(img.exif)
    return { ...meta, adaExif: !!img.exif?.length }
}

/**
 * ganti watermark sticker TANPA re-encode.
 * @param {Buffer} buffer               file sticker webp
 * @param {{packname?:string, author?:string, id?:string}} meta
 * @returns {Promise<Buffer>}           webp baru (frame & kualitas asli)
 */
export async function tulisWatermarkSticker(buffer, meta = {}) {
    const img = new Image()
    await img.load(buffer)
    const lama = parseExifSticker(img.exif)
    img.exif = bangunExifSticker({
        packname: meta.packname != null ? meta.packname : lama.packname,
        author: meta.author != null ? meta.author : lama.author,
        id: meta.id || lama.id || undefined,
        emojis: meta.emojis ?? lama.emojis
    })
    const out = await img.save(null)
    if (!out) throw new Error('gagal nulis EXIF sticker (node-webpmux balikin kosong)')
    return Buffer.isBuffer(out) ? out : Buffer.from(out)
}
