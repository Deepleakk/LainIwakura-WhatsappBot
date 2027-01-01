/**
 * linkpreview.js — kirim teks dengan LINK PREVIEW "large thumbnail" (gaya `;;play`).
 *
 * Kenapa dipisah: menu type 5 butuh bubble preview di ATAS widget A2UI, dan
 * sistem large-nya sama dengan `;;play`:
 *   - `linkPreview.previewType = 1` → thumbnail BESAR (bukan preview kecil 0)
 *   - thumbnail dikirim sebagai Buffer + width/height, zapo yang upload jadi
 *     HQ thumbnail (thumbnailDirectPath/mediaKey/…)
 *   - `matchedText` = URL yang ditampilkan sebagai link di baris pertama teks
 *
 * Thumbnail selalu di-crop LANDSCAPE (1024x576 → 640x360 → 480x270) dan kualitas
 * diturunkan sampai <= 256 KB, supaya tetap "large" tapi tidak bikin payload
 * kegedean.
 */

import axios from 'axios'
import { httpsV4 } from './net-v4.js'

export const BATAS_THUMB = 256 * 1024
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36'

/**
 * Crop buffer gambar jadi JPEG landscape untuk thumbnail large.
 * @param {Buffer} buf
 * @returns {Promise<{bytes: Buffer, w: number, h: number}>}
 */
export async function cropLandscape(buf) {
    // sharp WAJIB lewat pool (libvips tidak boleh ke-load di main thread)
    const { jalankanSharp } = await import('../media/sharp-pool.js')
    for (const [w, h] of [[1024, 576], [640, 360], [480, 270]]) {
        for (const q of [85, 75, 65, 55, 45]) {
            const bytes = await jalankanSharp('sharp.thumbCover', { buffer: buf, width: w, height: h, quality: q })
            if (bytes.length <= BATAS_THUMB) return { bytes, w, h }
        }
    }
    const bytes = await jalankanSharp('sharp.thumbCover', { buffer: buf, width: 320, height: 180, quality: 40 })
    return { bytes, w: 320, h: 180 }
}

/** Ambil gambar dari URL (IPv4) lalu crop landscape. */
export async function thumbDariUrl(url, { timeout = 20000 } = {}) {
    const r = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout,
        httpsAgent: httpsV4,
        headers: { 'User-Agent': UA }
    })
    return cropLandscape(Buffer.from(r.data))
}

/**
 * Kirim pesan teks + link preview large.
 *
 * @param {object} client zapo client
 * @param {string} jid
 * @param {object} opts
 * @param {string} opts.url link yang mau di-preview (mis. botLink dari config)
 * @param {string} [opts.teks] isi pesan; default = url
 * @param {string} [opts.title]
 * @param {string} [opts.description]
 * @param {{bytes: Buffer, w: number, h: number}|Buffer|null} [opts.thumbnail]
 * @param {number} [opts.previewType] 1 = large thumbnail (default), 0 = kecil
 * @param {object} [opts.sendOptions] mis. { quote, mentions }
 * @returns {Promise<object>} hasil send
 */
export async function kirimLinkPreview(client, jid, {
    url,
    teks,
    title = '',
    description = '',
    thumbnail = null,
    previewType = 1,
    sendOptions
} = {}) {
    if (!url || !/^https?:\/\//i.test(String(url))) throw new Error('url link preview tidak valid')

    let thumb = null
    if (thumbnail) {
        if (Buffer.isBuffer(thumbnail)) thumb = await cropLandscape(thumbnail)
        else if (thumbnail.bytes?.length) thumb = thumbnail
    }

    return client.message.send(jid, {
        type: 'text',
        text: teks || String(url),
        linkPreview: {
            matchedText: String(url),
            previewType,
            title: String(title || ''),
            description: String(description || '').slice(0, 300),
            ...(thumb ? { thumbnail: { bytes: thumb.bytes, width: thumb.w, height: thumb.h } } : {})
        }
    }, sendOptions)
}