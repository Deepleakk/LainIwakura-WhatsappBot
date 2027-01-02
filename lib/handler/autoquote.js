/**
 * autoquote.js — SATU pintu quote otomatis buat pesan command.
 *
 * Owner 3 Jan 2027: command yang tidak bawa quote sendiri (mis. kirim stiker /
 * sticker pack / pesan manual via client.message.send tanpa opsiReply) tetap
 * otomatis di-quote ke pesan command-nya lewat replytype. Konten yang memang
 * tidak kompatibel dengan contextInfo (stiker pack, reaction, revoke, dll) di-
 * deteksi lewat `kontenBisaQuote()` lalu dibiarkan dikirim apa adanya.
 *
 * Cara kerja:
 *   • dispatch.js membungkus eksekusi command dengan `denganKonteksCommand`.
 *   • wrapper client.message.send di socket.js memanggil `lengkapiOpsiKirim`.
 *   • Hanya pesan ke chat yang sama dengan command (bukan kirim ke chat lain).
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { kontenBisaQuote, opsiReply } from './replytype.js'

export const commandContext = new AsyncLocalStorage()

/** Jalankan command dengan konteks pesan pemicunya (AsyncLocalStorage). */
export function denganKonteksCommand(msg, fn) {
    return commandContext.run({ msg }, fn)
}

/** Ambil msg command yang sedang berjalan (atau null di luar command). */
export function commandAktif() {
    return commandContext.getStore()?.msg ?? null
}

/**
 * Lengkapi opsi kirim dengan quote + metadata replytype kalau belum ada quote.
 * @param {string} jid
 * @param {*} konten  konten yang dikirim ke client.message.send
 * @param {object|undefined} opsi
 * @returns {object|undefined}
 */
export function lengkapiOpsiKirim(jid, konten, opsi) {
    const msg = commandAktif()
    if (!msg || !jid || jid !== msg.from) return opsi
    // hormati opsi eksplisit: sudah ada quote atau sengaja minta tanpa quote
    if (opsi && typeof opsi === 'object' && (opsi.quote || opsi.tanpaQuote === true)) return opsi
    if (!kontenBisaQuote(konten)) return opsi
    // lewat replytype: quote asli (bawa quotedMessage) + metadata tipe aktif
    const base = typeof msg.opsiReply === 'function'
        ? msg.opsiReply()
        : opsiReply(msg.key)
    if (!base || !base.quote) return opsi

    const ctxBase = base.contextInfo
    const ctxOpsi = opsi && typeof opsi === 'object' ? opsi.contextInfo : undefined
    let contextInfo
    if (ctxBase || ctxOpsi) {
        contextInfo = { ...(ctxBase ?? {}), ...(ctxOpsi ?? {}) }
        if (ctxBase?.raw || ctxOpsi?.raw) {
            contextInfo.raw = { ...(ctxBase?.raw ?? {}), ...(ctxOpsi?.raw ?? {}) }
        }
    }
    const hasil = { ...base, ...(opsi && typeof opsi === 'object' ? opsi : {}) }
    hasil.quote = base.quote
    if (contextInfo) hasil.contextInfo = contextInfo
    return hasil
}
