/**
 * hapus-pesan.js — hapus pesan lewat REVOKE BIASA (bukan dmsg/fmsg).
 *
 * Owner (2026-12-16): "dmsg sekarang fixed" tapi handler anti TIDAK boleh
 * pakai jalur itu lagi. Mesinnya sama dengan `commands/group/delete.js`
 * (sudah terbukti di device): `client.message.send(jid, { type:'revoke', target })`.
 *
 * Bentuk key revoke yang penting:
 *   • pesan SENDIRI   → `{ remoteJid, id, fromMe:true }` (participant JANGAN
 *     ditempel, key-nya jadi ga match → server nolak hapus)
 *   • pesan ORANG LAIN → `participant` (author) WAJIB ada, `fromMe:false`
 */

/**
 * Bangun objek `target` revoke dari sebuah `msg`.
 * @param {object} msg pesan hasil dispatch (punya key/from/senderLid)
 * @param {string} [id] id pesan; default id pesan itu sendiri
 * @returns {{remoteJid:string,id:string,fromMe:boolean,participant?:string}|null}
 */
export function targetRevoke(msg, id = '') {
    const targetId = String(id || msg?.key?.id || '').trim()
    if (!targetId || !msg?.from) return null
    const fromMe = msg?.key?.fromMe === true
    const author = String(msg?.key?.participant ?? msg?.senderLid ?? msg?.senderBare ?? '').trim()
    const target = { remoteJid: msg.from, id: targetId, fromMe }
    if (!fromMe && author) target.participant = author
    return target
}

/**
 * Hapus satu pesan dengan revoke biasa.
 * @returns {Promise<boolean>} true kalau perintah revoke terkirim
 */
export async function hapusPesanBiasa(msg, id = '') {
    const target = targetRevoke(msg, id)
    if (!target) return false
    try {
        await msg.client.message.send(msg.from, { type: 'revoke', target }, {})
        return true
    } catch (err) {
        const { logError } = await import('../handler/log.js')
        logError('[hapus-pesan] revoke gagal', String(err?.message ?? err))
        return false
    }
}

export default { targetRevoke, hapusPesanBiasa }