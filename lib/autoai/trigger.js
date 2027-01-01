/**
 * trigger.js — kapan autoai NYAUT?
 *
 * Autoai cuma bales kalau:
 *   1. NAMA PERSONA dipanggil dalam 1 KATA. Pencocokan pake **URUTAN HURUF**
 *      (kata harus muncul berurutan di nama — substring):
 *      persona `shinobu` → `shino` ✓ `shin` ✓ `nobu` ✓ `hino` ✓ (`nobu` =
 *      huruf terakhir, tetep dicek urut n-o-b-u di dalam s-h-i-n-o-b-u).
 *      TAPI `shnu` ✗ (ga berurutan/ga nyambung) dan `shinobux` ✗ (kepanjangan).
 *   2. User nge-REPLY pesan bot.
 *   3. Bot di-TAG (mention).
 *
 * "1 kata" = dicek per-kata utuh (word boundary). Minimal `MIN_PANJANG` huruf
 * (default 3) biar kata umum kaya "ai"/"a" ga bikin nyaut.
 *
 * API:
 *   aliasPersona(nama)                       → ['takanashi-hoshino','takanashi','hoshino']
 *   cariSapaan(teks, nama, opts)             → { ok, kata, alias }
 *   daftarMention(msg)                       → ['628...@s.whatsapp.net', ...]
 *   botIds(client)                           → { pn, lid }
 *   apakahDipanggil(msg, nama, opts)         → { dipanggil, alasan, kata? }
 */

import { getContextInfo } from 'zapo-js'
import { cleanId, numberToLid, lidToNumber } from '../handler/lid-cache.js'

export const MIN_PANJANG = 3

// cleanId: buang '@domain' + ':device' dulu → digit murni.
// PENTING: credentials bot punya device suffix (meJid '628...:48@s.whatsapp.net',
// meLid '250...:48@lid') — kalau di-digit mentah, device '48' nempel di ekor
// dan match mention/reply SELALU GAGAL.
const digit = (j) => cleanId(j)

/** bagian nama yg bisa dipake manggil (nama penuh + tiap segmen strip) */
export function aliasPersona(nama) {
    const slug = String(nama ?? '').trim().toLowerCase()
    if (!slug) return []
    const segmen = slug.split(/[-_\s]+/).filter((s) => s.length >= MIN_PANJANG)
    return [...new Set([slug, ...segmen])].filter((s) => s.length >= MIN_PANJANG)
}

/**
 * Cari sapaan nama persona di teks.
 * @returns {{ ok: boolean, kata?: string, alias?: string }}
 */
export function cariSapaan(teks, nama, { minPanjang = MIN_PANJANG } = {}) {
    const batas = Math.max(1, Number(minPanjang) || MIN_PANJANG)
    const aliases = aliasPersona(nama).filter((a) => a.length >= batas)
    if (!aliases.length) return { ok: false }
    // ambil kata (huruf/angka, boleh ada strip di tengah) — unicode aman
    const kataKata = String(teks ?? '').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) ?? []
    for (const kata of kataKata) {
        const bersih = kata.replace(/^-+|-+$/g, '')
        if (!bersih || bersih.length < batas) continue
        for (const alias of aliases) {
            // kata harus muncul BERURUTAN di alias (substring): 'shino' ✓
            // 'nobu' ✓ (huruf terakhir), 'shnu' ✗, 'shinobux' ✗
            if (alias.includes(bersih)) return { ok: true, kata: bersih, alias }
        }
    }
    return { ok: false }
}

/** semua mention di pesan (dari contextInfo, tipe pesan apa pun) */
export function daftarMention(msg) {
    const raw = msg?.message || msg?.rawMessage || {}
    const ctx = getContextInfo(raw) || {}
    const jids = ctx.mentionedJid ?? ctx.mentionedJids ?? []
    return (Array.isArray(jids) ? jids : [jids]).filter(Boolean).map(String)
}

/** identitas bot (PN + LID) — LID diambil dari credentials / lid-cache */
export function botIds(client) {
    let kred = client?.auth?.credentials
    if (!kred && typeof client?.getCredentials === 'function') {
        try { kred = client.getCredentials() } catch { /* diem aja */ }
    }
    kred = kred ?? {}
    const pn = digit(kred.meJid)
    const lid = digit(kred.meLid) || (pn ? digit(numberToLid(pn)) : '')
    return { pn, lid }
}

/** jid ini punya bot? (PN / LID / LID yg ke-map ke PN bot) */
function milikBot(jid, ids) {
    const d = digit(jid)
    if (!d) return false
    if (d === ids.pn || (ids.lid && d === ids.lid)) return true
    const pn = digit(lidToNumber(jid))
    return !!pn && pn === ids.pn
}

/**
 * user nge-reply pesan bot?
 * `quoted.key.fromMe` bisa false di grup kalau pesan bot dikirim pake LID
 * (participant = LID bot, bukan PN) → cek juga sender/participant vs id bot.
 */
export function balasPesanBot(msg) {
    const q = msg?.quoted
    if (!q) return false
    if (q.key?.fromMe === true) return true
    const ids = botIds(msg?.client)
    if (!ids.pn && !ids.lid) return false
    return [q.sender, q.key?.participant, q.participant].some((j) => j && milikBot(j, ids))
}

/** bot di-tag? (mention PN atau LID) */
export function botDiTag(msg) {
    const ids = botIds(msg?.client)
    if (!ids.pn && !ids.lid) return false
    return daftarMention(msg).some((j) => milikBot(j, ids))
}

/**
 * Keputusan: pesan ini manggil autoai atau nggak?
 * @returns {{ dipanggil: boolean, alasan: 'nama'|'reply'|'mention'|null, kata?: string }}
 */
export function apakahDipanggil(msg, nama, opts = {}) {
    if (!msg) return { dipanggil: false, alasan: null }
    const teks = String(msg.text ?? msg.body ?? msg.quoted?.text ?? '')
    const sapaan = cariSapaan(teks, nama, opts)
    if (sapaan.ok) return { dipanggil: true, alasan: 'nama', kata: sapaan.kata }
    if (balasPesanBot(msg)) return { dipanggil: true, alasan: 'reply' }
    if (botDiTag(msg)) return { dipanggil: true, alasan: 'mention' }
    return { dipanggil: false, alasan: null }
}

export default { aliasPersona, cariSapaan, daftarMention, botIds, balasPesanBot, botDiTag, apakahDipanggil, MIN_PANJANG }
