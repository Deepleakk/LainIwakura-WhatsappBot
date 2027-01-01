/**
 * proto-media.js — pintu bersama buat KIRIM tipe pesan proto "baru" yang belum
 * punya command (audio sticker, music message, album, ptv, spoiler, conditional
 * reveal, sticker pack).
 *
 * Kenapa dipisah: beberapa command butuh langkah yang sama (upload media →
 * petakan field crypto proto → kirim). Supaya tidak ada 5 salinan logika yang
 * gampang melenceng, semua lewat sini.
 *
 * Catatan penting (hasil bongkar spec, lihat agent-helper/proto-notes.md):
 *  - `client.message.upload(buf, {type, mimetype})` → objek berisi
 *    url/directPath/mediaKey/fileSha256/fileEncSha256/fileLength/mediaKeyTimestamp.
 *  - Field crypto itu WAJIB dipetakan ke tiap *Message proto; kalau lupa,
 *    media terkirim tapi tidak bisa di-download penerima.
 *  - `client.message.send(jid, content, opts)` dipakai buat kirim konten proto mentah.
 */
import { logError } from '../handler/log.js'

const ke = (v) => {
  if (v == null) return v
  if (Buffer.isBuffer(v)) return v
  if (v instanceof Uint8Array) return v
  try { return Buffer.from(v) } catch { return v }
}

/** Upload buffer sekali, kembalikan objek siap-pakai (null kalau gagal). */
export async function uploadMedia(client, buffer, { type = 'image', mimetype = 'image/jpeg' } = {}) {
    if (!buffer || !buffer.length) throw new Error('buffer kosong')
    const up = await client.message.upload(buffer, { type, mimetype })
    if (!up) throw new Error('upload gagal: kosong')
    for (const k of ['url', 'directPath', 'mediaKey', 'fileSha256', 'fileEncSha256']) {
        if (!up[k]) throw new Error(`upload gagal: field ${k} tidak ada`)
    }
    return up
}

/**
 * Petakan hasil upload ke field media proto (url, directPath, mediaKey, …).
 * `ekstra` digabung terakhir (mimetype, dimensi, caption, dsb).
 */
export function fieldMedia(up, ekstra = {}) {
    return {
        url: up.url,
        directPath: up.directPath,
        mediaKey: ke(up.mediaKey),
        fileSha256: ke(up.fileSha256),
        fileEncSha256: ke(up.fileEncSha256),
        fileLength: up.fileLength ? Number(up.fileLength) : undefined,
        mediaKeyTimestamp: up.mediaKeyTimestamp ? Number(up.mediaKeyTimestamp) : Math.floor(Date.now() / 1000),
        ...ekstra
    }
}

/**
 * Kirim konten proto mentah ke jid.
 * @param {object} client
 * @param {string} jid
 * @param {object} content  mis. { musicMessage: {...} }
 * @param {object} [opts]   { quoted, ... } diteruskan ke client.message.send
 */
export async function kirimProto(client, jid, content, opts = {}) {
    if (!content || typeof content !== 'object') throw new Error('content proto kosong')
    const nama = Object.keys(content)[0]
    try {
        const hasil = await client.message.send(jid, content, opts)
        return hasil
    } catch (err) {
        logError(`proto-media kirim ${nama}`, err)
        throw err
    }
}

/**
 * Kirim pesan yang isinya dibungkus `FutureProofMessage` (spoiler, question,
 * statusAddYours, audioStickerMessage). Inner message boleh objek proto apa pun.
 */
export async function kirimFutureProof(client, jid, wrapperKey, innerMessage, opts = {}) {
    return kirimProto(client, jid, { [wrapperKey]: { message: innerMessage } }, opts)
}

/** ms → detik (minimal 1, buat field `seconds`) */
export const keDetik = (ms) => Math.max(1, Math.round(Number(ms || 0) / 1000))

export default { uploadMedia, fieldMedia, kirimProto, kirimFutureProof, keDetik }
