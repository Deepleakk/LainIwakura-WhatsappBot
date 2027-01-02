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
 * Dipakai di 3 tempat:
 *  • command `.reactsticker` → `commands/tools/reactsticker.js`
 *  • `msg.react('✅')` di `lib/handler/message.js` → SEMUA react sukses command
 *    jadi stiker sukses (`path.success` = Success.mp4, Log 532)
 *  • `msg.react('⏳')` di `lib/handler/message.js` → reaction proses jadi
 *    stiker proses (`path.process` = Process.mp4, Log 533). Stiker proses
 *    DIINGAT (Map per pesan target) supaya sebelum stiker sukses / gagal
 *    dikirim, stiker prosesnya DIHAPUS dulu lewat revoke pesan sendiri
 *    (owner: "sticker nya bisa di hapus jadi nanti process sticker nya hapus
 *    baru kasih yg sucess").
 *
 * Aset react sukses (Log 532): `path.success` = `assets/video/Success.mp4`.
 * Aset react proses (Log 533): `path.process` = `assets/video/Process.mp4`.
 * Video → webp animasi lewat pipeline `sticker-encode.js` (sama seperti `.sticker`
 * video, dijamin ≤ batas ukuran WA) lalu ditempel EXIF pack 'Reaction' +
 * author nama bot. Buffer hasil encode DI-CACHE di memori per aset (kunci =
 * path+size+mtime) biar command berikutnya nggak encode ulang. Kalau file aset
 * berupa gambar, tetap lewat wa-sticker-formatter; kalau `success` nggak ada,
 * fallback ke `path.sticker` lama.
 *
 * Fallback selalu ada: kalau stiker gagal (aset hilang / encode / upload error)
 * → emoji biasa (owner: "kalo gagal fallback ke react biasa ... 2-2nya gpp").
 */

const POLA_VIDEO = /\.(mp4|mov|webm|mkv|m4v|3gp|gif)$/i
const cacheStiker = new Map()      // assetKey → { key, buffer }
const sedangBikin = new Map()     // assetKey → { key, promise }
const stikerProses = new Map()    // `${jid}|${targetId}` → { id, ts }
const MAKS_PROSES = 500

function namaBot() {
    // AUTHOR = NAMA BOT dari config (owner: "authon nya jgn bot, pake namabot")
    return String(getConfig()?.ConfigBot?.Bot?.Name ?? '').trim() || 'Bot'
}

const kunciProses = (jid, targetKey) =>
    `${targetKey?.remoteJid || jid}|${targetKey?.id || ''}`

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

/** File aset yang dipakai untuk sebuah jenis react ('success' | 'process'). */
function fileAsetStiker(asset) {
    if (asset === 'process') {
        const p = pathAset('process')
        return p && existsSync(p) ? p : null
    }
    const file = pathAset('success')
    if (file && existsSync(file)) return file
    // fallback lama: gambar stiker statis kalau success nggak ada
    const img = pathAset('sticker')
    return img && existsSync(img) ? img : null
}

async function buatStikerBuffer(asset = 'success') {
    const file = fileAsetStiker(asset)
    if (!file) return null

    const st = statSync(file)
    const key = `${file}:${st.size}:${st.mtimeMs}`
    const cached = cacheStiker.get(asset)
    if (cached?.key === key && cached.buffer) return cached.buffer
    const berjalan = sedangBikin.get(asset)
    if (berjalan?.key === key) return berjalan.promise

    const bikin = (async () => {
        const webp = POLA_VIDEO.test(file)
            ? await buatStikerVideo(readFileSync(file))
            : await buatStikerGambar(file)
        if (webp?.length) cacheStiker.set(asset, { key, buffer: webp })
        return webp
    })()
    sedangBikin.set(asset, { key, promise: bikin })
    try {
        return await bikin
    } finally {
        if (sedangBikin.get(asset)?.key === key) sedangBikin.delete(asset)
    }
}

/**
 * Kirim stiker react ke pesan target.
 * @param {object} client
 * @param {string} jid
 * @param {object} targetKey key pesan target
 * @param {string} [fallbackEmoji]
 * @param {{ asset?: 'success'|'process' }} [opts]
 * @returns {Promise<{ stiker: boolean, id: string|null }>}
 */
export async function kirimReactSticker(client, jid, targetKey, fallbackEmoji = '✅', opts = {}) {
    if (!targetKey?.id) return { stiker: false, id: null }
    const asset = opts?.asset === 'process' ? 'process' : 'success'
    const kProses = kunciProses(jid, targetKey)

    // Proses: kalau masih ada (pending / sudah terkirim) → jangan kirim dobel
    if (asset === 'process') {
        const ada = stikerProses.get(kProses)
        if (ada?.promise) return ada.promise
        if (ada?.id) {
            if (Date.now() - ada.ts <= 10 * 60 * 1000) return { stiker: true, id: ada.id }
            stikerProses.delete(kProses)
        }
    }

    const jalan = async () => {
        try {
            const webp = await buatStikerBuffer(asset)
            if (webp?.length) {
                // zapo nge-merge `content.messageContextInfo` sendiri
                // (withMessageContextInfo di client/messaging/messages.js), jadi
                // tinggal nempel di content — upload stiker juga ditangani zapo.
                const partisipan = targetKey.participant
                    ? String(targetKey.participant).replace(/:\d+@/, '@')
                    : undefined
                const terkirim = await client.message.send(jid, {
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
                const id = terkirim?.key?.id ?? terkirim?.id ?? null
                return { stiker: true, id }
            }
        } catch (err) {
            // log tanpa syarat debug — biar kegagalan kelihatan di panel
            logError(`reactsticker kirim stiker ${asset}`, err)
        }
        // fallback: emoji biasa
        await client.message.send(jid, { type: 'reaction', emoji: fallbackEmoji, target: targetKey }).catch(() => {})
        return { stiker: false, id: null }
    }

    if (asset !== 'process') return jalan()

    // Ingat proses sejak AWAL (promise) biar react('✅') yang datang cepat
    // tetap nunggu proses selesai lalu menghapus stikernya.
    const bikin = jalan()
    stikerProses.set(kProses, { promise: bikin, ts: Date.now() })
    const hasil = await bikin.catch(() => ({ stiker: false, id: null }))
    if (hasil?.stiker && hasil.id) {
        // bersihin entri lama biar Map nggak bocor
        for (const [k, v] of stikerProses) {
            if (stikerProses.size < MAKS_PROSES) break
            if (!v.promise && Date.now() - v.ts > 10 * 60 * 1000) stikerProses.delete(k)
        }
        stikerProses.set(kProses, { id: hasil.id, ts: Date.now() })
    } else if (stikerProses.get(kProses)?.promise === bikin) {
        stikerProses.delete(kProses)
    }
    return hasil
}

/** Apakah pesan target masih punya stiker proses yang diingat? */
export function adaStikerProses(jid, targetKey) {
    const k = kunciProses(jid, targetKey)
    const v = stikerProses.get(k)
    if (!v) return false
    if (v.promise) return true
    if (Date.now() - v.ts > 10 * 60 * 1000) {
        stikerProses.delete(k)
        return false
    }
    return true
}

/**
 * Hapus stiker proses (revoke pesan sticker sendiri) — dipanggil sebelum
 * stiker sukses/emoji gagal dikirim. Aman kalau nggak ada stiker proses.
 * @returns {Promise<boolean>} true kalau ada revoke yang dikirim
 */
export async function hapusStikerProses(client, jid, targetKey) {
    const k = kunciProses(jid, targetKey)
    let v = stikerProses.get(k)
    if (!v) return false
    if (v.promise) {
        // tunggu proses selesai terkirim dulu, baru id-nya keisi
        await v.promise.catch(() => {})
        v = stikerProses.get(k)
    }
    if (!v?.id) {
        if (!v?.promise) stikerProses.delete(k)
        return false
    }
    stikerProses.delete(k)
    try {
        await client.message.send(jid, {
            type: 'revoke',
            target: { remoteJid: jid, id: v.id, fromMe: true }
        }, {})
        return true
    } catch (err) {
        logError('reactsticker hapus stiker proses', err)
        return false
    }
}
