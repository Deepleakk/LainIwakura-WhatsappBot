/**
 * sw-react.js — REACTION ke STATUS/STORY (inti autoreactsw).
 *
 * Hasil ngulik: reaction status di WA **BUKAN** pesan reactionMessage biasa.
 * Status pakai receipt bertipe: `<receipt type="sender" to="status@broadcast"
 * id=<status id> participant=<pengunggah>>` lalu reaction-nya nempel di sisanya.
 * Kalau dikirim sebagai `message` biasa (reactionMessage), server terima TAPI
 * ga nempel → itu tepat keluhan "katanya terkirim tapi ga ada".
 *
 * Alur yang bener (urutannya penting):
 *   1) receipt **delivery** (type='delivery')  → bot "menerima" status
 *   2) receipt **read**      (type='read')     → bot "nonton" status (READ SW)
 *   3) reaction              (message ke status@broadcast, key bawa participant)
 *
 * Semua dikirim ke `status@broadcast`, dan key reaction WAJIB { remoteJid:
 * status@broadcast, id, participant, fromMe:false }.
 */

import { cleanId, lidToNumber } from './lid-cache.js'

export const STATUS_JID = 'status@broadcast'

/**
 * jid pengunggah status dalam bentuk **PN** (`@s.whatsapp.net`).
 *
 * TEMUAN (nyontek OURIN MD, `src/connection.js`): status WA pakai addressing
 * **LID** (`123@lid`), dan `statusJidList`/`recipients` + reaction HARUS pakai
 * PN. OURIN konversi LID→PN DULU lalu SKIP kalau masih `@lid`:
 *   `if (participant && !participant.endsWith('@lid'))`
 * Makanya reaction kita "terkirim" tapi ga nempel: participant-nya masih LID.
 */
export function jidPengunggah(ev = {}) {
    const k = ev.key ?? {}
    return String(
        k.participantPn ?? k.participantAlt ?? k.participant ?? k.remoteJidAlt ?? k.remoteJid ?? ev.participant ?? ''
    ).trim()
}

/** true kalau jid masih LID (ditolak server buat status) */
export const masihLid = (jid) => String(jid ?? '').endsWith('@lid')

/**
 * Konversi LID → PN pakai lid-cache bot. Kalau ga ketemu, coba buang suffix
 * (trik OURIN: `@lid` → `@s.whatsapp.net`) lalu cek cache sekali lagi.
 * @returns {string} jid PN, atau '' kalau ga bisa dipastikan
 */
export function kePn(jid) {
    const s = String(jid ?? '').trim()
    if (!s) return ''
    if (!masihLid(s)) return s
    try {
        const nomor = lidToNumber(cleanId(s))
        if (nomor) return `${nomor}@s.whatsapp.net`
    } catch { /* cache ga siap */ }
    // fallback OURIN: ganti suffix — HANYA kalau angka-nya kelihatan nomor valid
    const angka = s.split('@')[0].replace(/\D/g, '')
    if (angka && angka.length >= 8) return `${angka}@s.whatsapp.net`
    return ''
}

/**
 * Bangun key status dari event. `fromMe` SENGAJA false: reaction bot bereaksi
 * ke status ORANG LAIN (kalau status bot sendiri, caller yang atur).
 */
export function keyStatus(ev = {}, { fromMe = false } = {}) {
    const base = ev.key ?? {}
    const id = String(base.id ?? ev.id ?? '')
    const participant = jidPengunggah(ev)
    return {
        remoteJid: STATUS_JID,
        fromMe,
        id,
        ...(participant ? { participant } : {})
    }
}

/**
 * Nonton status (READ) — INI yang bikin "bot read sw".
 * @returns {Promise<{delivery:boolean, read:boolean, error?:string}>}
 */
export async function bacaStatus(client, ev = {}) {
    const key = keyStatus(ev)
    if (!key.id) return { delivery: false, read: false, error: 'id status kosong' }
    // ⚠️ `client.message.sendReceipt` WAJIB dikasih EVENT MENTAH
    // (`{ key: { remoteJid, id, participant, isBroadcast } }`), BUKAN objek
    // `{ to, id, type }`. Kalau dikasih objek flat → error
    // "Cannot read properties of undefined (reading 'remoteJid')".
    const eventReceipt = {
        key: {
            remoteJid: key.remoteJid,          // status@broadcast
            id: key.id,
            fromMe: false,
            isBroadcast: true,                 // penanda chat broadcast
            ...(key.participant ? { participant: key.participant } : {})
        },
        message: ev.message ?? {}
    }
    // participant PN dulu (status LID ditolak server — sama kayak reactStatus)
    const pn = kePn(key.participant)
    if (!pn || masihLid(pn)) {
        return { delivery: false, read: false, error: `participant masih LID (${key.participant})` }
    }
    eventReceipt.key.participant = pn

    const out = { delivery: false, read: false }
    for (const type of ['delivery', 'read']) {
        try {
            await client.message.sendReceipt(eventReceipt, { type })
            out[type] = true
        } catch (err) {
            out.error = `${type}: ${err.message}`
        }
    }
    return out
}

/**
 * React status dengan emoji.
 * @returns {Promise<{ok:boolean, key:object, error?:string}>}
 */
export async function reactStatus(client, ev = {}, emoji = '🔥') {
    const key = keyStatus(ev)
    if (!key.id) return { ok: false, key, error: 'id status kosong' }

    // ⚠️ KUNCI (nyontek OURIN): participant status HARUS PN, bukan @lid.
    // OURIN skip total kalau participant masih `@lid`:
    //   if (participant && !participant.endsWith('@lid')) { ...react... }
    const pn = kePn(key.participant)
    if (!pn || masihLid(pn)) {
        return { ok: false, key, error: `participant masih LID (${key.participant}) — server nolak reaction status LID` }
    }

    const target = { ...key, participant: pn }
    try {
        // `recipients` = padanan `statusJidList` di baileys: daftar device/PN
        // penerima status. Tanpa ini, stanza ga difanout ke publikasi status.
        await client.message.send(STATUS_JID, { type: 'reaction', emoji, target }, { recipients: [pn] })
        return { ok: true, key: target, pn }
    } catch (err) {
        return { ok: false, key: target, error: err.message }
    }
}

/** baca DULU lalu react — urutan yang dipakai WA Web */
export async function bacaLaluReact(client, ev = {}, emoji = '🔥') {
    const baca = await bacaStatus(client, ev)
    const react = await reactStatus(client, ev, emoji)
    return { baca, react }
}

export default { STATUS_JID, jidPengunggah, keyStatus, bacaStatus, reactStatus, bacaLaluReact }
