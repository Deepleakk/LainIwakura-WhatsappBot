import { readFileSync, existsSync, statSync } from 'node:fs'
import { Sticker, StickerTypes } from 'wa-sticker-formatter'
import { logError } from './log.js'
import { getConfig } from './session-config.js'
import { pathAset } from '../function/asset.js'

/**
 * React stiker — pesan STIKER yang di-link ke pesan target lewat
 * `messageContextInfo.messageAssociation` (`associationType: 11` =
 * STICKER_ANNOTATION, proto zapo-js). BUKAN reactionMessage (field-nya cuma
 * key/text/groupingKey/senderTimestampMs → sticker dibuang encode) dan BUKAN
 * quote. Fitur baru WA (Baileys PR #3468, merged 26 Des 2026).
 *
 * Dipakai di 2 tempat (Log 527):
 *  • command `.reactsticker` → `commands/tools/reactsticker.js`
 *  • `msg.react('✅')` di `lib/handler/message.js` → SEMUA react sukses command
 *    jadi stiker; gagal (❌) & status (⏳) tetap emoji biasa.
 *
 * Aset react sukses (Log 532): `path.success` = `assets/video/Success.mp4`.
 * Video → webp animasi lewat pipeline `sticker-encode.js` (sama seperti `.sticker`
 * video, dijamin ≤ batas ukuran WA) lalu ditempel EXIF pack 'Reaction' +
 * author nama bot. Buffer hasil encode DI-CACHE di memori (kunci = path+size+
 * mtime) biar command sukses berikutnya nggak encode ulang. Kalau file aset
 * berupa gambar, tetap lewat wa-sticker-formatter; kalau `success` nggak ada,
 * fallback ke `path.sticker` lama.
 *
 * Fallback selalu ada: kalau stiker gagal (aset hilang / encode / upload error)
 * → emoji biasa (owner: "kalo gagal fallback ke react biasa ... 2-2nya gpp").
 */

const POLA_VIDEO = /\.(mp4|mov|webm|mkv|m4v|3gp|gif)$/i
let cacheSuccess = { key: null, buffer: null }
let sedangBikin = null

function namaBot() {
    // AUTHOR = NAMA BOT dari config (owner: "authon nya jgn bot, pake namabot")
    return String(getConfig()?.ConfigBot?.Bot?.Name ?? '').trim() || 'Bot'
}

/** Gambar diam → stiker webp via wa-sticker-formatter (pack 'Reaction'). */
async function buatStikerGambar(file) {
    const st = new Sticker(readFileSync(file), {
        pack: 'Reaction',
        author: namaBot(),
        type: StickerTypes.FULL,
        quality: 75
    })
    return st.toBuffer()
}

/** Video → webp animasi (pipeline sticker-encode) + EXIF pack 'Reaction'. */
async function buatStikerVideo(buffer) {
    const { encodeVideoToWebp } = await import('../function/sticker-encode.js')
    const { tulisWatermarkSticker } = await import('../function/sticker-exif.js')
    const hasil = await encodeVideoToWebp(buffer)
    if (!hasil?.buffer?.length) throw new Error('encode webp video kosong')
    return await tulisWatermarkSticker(hasil.buffer, {
        packname: 'Reaction',
        author: namaBot()
    })
}

async function buatStikerBuffer() {
    const file = pathAset('success')
    if (!file || !existsSync(file)) {
        // fallback lama: gambar stiker statis kalau ada
        const img = pathAset('sticker')
        return img && existsSync(img) ? await buatStikerGambar(img) : null
    }

    const st = statSync(file)
    const key = `${file}:${st.size}:${st.mtimeMs}`
    if (cacheSuccess.key === key && cacheSuccess.buffer) return cacheSuccess.buffer
    if (sedangBikin?.key === key) return sedangBikin.promise

    const bikin = (async () => {
        const webp = POLA_VIDEO.test(file)
            ? await buatStikerVideo(readFileSync(file))
            : await buatStikerGambar(file)
        if (webp?.length) cacheSuccess = { key, buffer: webp }
        return webp
    })()
    sedangBikin = { key, promise: bikin }
    try {
        return await bikin
    } finally {
        if (sedangBikin?.key === key) sedangBikin = null
    }
}

export async function kirimReactSticker(client, jid, targetKey, fallbackEmoji = '✅') {
    if (!targetKey?.id) return null
    try {
        const webp = await buatStikerBuffer()
        if (webp?.length) {
            // zapo nge-merge `content.messageContextInfo` sendiri
            // (withMessageContextInfo di client/messaging/messages.js), jadi
            // tinggal nempel di content — upload stiker juga ditangani zapo.
            const partisipan = targetKey.participant
                ? String(targetKey.participant).replace(/:\d+@/, '@')
                : undefined
            return await client.message.send(jid, {
                type: 'sticker',
                media: webp,
                messageContextInfo: {
                    messageAssociation: {
                        associationType: 11, // STICKER_ANNOTATION
                        parentMessageKey: {
                            remoteJid: targetKey.remoteJid || jid,
                            fromMe: !!targetKey.fromMe,
                            id: targetKey.id,
                            ...(partisipan ? { participant: partisipan } : {})
                        }
                    }
                }
            }, {})
        }
    } catch (err) {
        // log tanpa syarat debug — biar kegagalan kelihatan di panel
        logError('reactsticker kirim stiker', err)
    }
    // fallback: emoji biasa
    return client.message.send(jid, { type: 'reaction', emoji: fallbackEmoji, target: targetKey }).catch(() => {})
}
