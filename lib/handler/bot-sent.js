/**
 * bot-sent.js — catatan ID pesan yang DIKIRIM BOT sendiri.
 *
 * Kenapa perlu:
 *   Pesan dari akun bot sendiri masuk sebagai `fromMe: true` — sama kayak
 *   pesan yang owner ketik manual dari WA primary/app. Autorespond harus
 *   TETAP membalas pesan manual dari nomor bot, tapi TIDAK boleh membalas
 *   echo pesan yang dikirim bot (hasil command / balasan otomatis) → kalau
 *   nggak, bisa loop.
 *
 * Caranya: hook `client.message.send` (lib/socket.js) mencatat message-id
 * hasil kirim ke Map kecil (TTL 30 menit, maks 2000 entri). Waktu event
 * `fromMe` masuk, `pesanDariBot(key.id)` true → abaikan.
 *
 * ID WA unik global, jadi cukup disimpan tanpa chat jid (aman kalau jid
 * balik dalam bentuk LID/PN berbeda).
 */

const TTL_MS = 30 * 60 * 1000
const MAX_ENTRI = 2000

/** id → timestamp kirim */
const terkirim = new Map()

function rapikanId(id) {
    return String(id ?? '').trim()
}

function buangBasi(now = Date.now()) {
    for (const [id, ts] of terkirim) {
        if (now - ts > TTL_MS) terkirim.delete(id)
        else break
    }
    while (terkirim.size > MAX_ENTRI) {
        const tertua = terkirim.keys().next().value
        if (tertua === undefined) break
        terkirim.delete(tertua)
    }
}

/** Catat satu message-id yang baru dikirim bot. */
export function catatPesanBot(id, now = Date.now()) {
    const kunci = rapikanId(id)
    if (!kunci) return false
    terkirim.delete(kunci)
    terkirim.set(kunci, now)
    buangBasi(now)
    return true
}

/** true kalau message-id ini tercatat sebagai kiriman bot sendiri. */
export function pesanDariBot(id, now = Date.now()) {
    const kunci = rapikanId(id)
    if (!kunci) return false
    const ts = terkirim.get(kunci)
    if (!ts) return false
    if (now - ts > TTL_MS) {
        terkirim.delete(kunci)
        return false
    }
    return true
}

/**
 * Ambil message-id dari hasil `client.message.send` (bentuk hasil beda-beda:
 * `{ key: { id } }`, `{ id }`, `{ messageId }`).
 */
export function idDariHasilKirim(hasil) {
    return rapikanId(hasil?.key?.id ?? hasil?.id ?? hasil?.messageId ?? '')
}

/** Bersihin catatan (buat tes / reconnect). */
export function resetPesanBot() {
    terkirim.clear()
}

export default { catatPesanBot, pesanDariBot, idDariHasilKirim, resetPesanBot }
