import { getConfig } from './session-config.js'

// LIVE read — config session aktif (jadibot pake config-nya sendiri)
const S = () => getConfig()?.ConfigBot?.Settings ?? {}

// SECURITY: nomor owner HANYA dari config (Owner array/string + PairingNumber).
// Flag owner di lid-cache TIDAK dipercaya — mutable & ke-propagasi (bug LID
// jadi owner). Config-only, bypass rate-limit pun cuma buat nomor config.
function ownerNums() {
    const cfg = getConfig()?.ConfigBot?.Bot ?? {}
    const raw = Array.isArray(cfg.Owner) ? cfg.Owner : [cfg.Owner]
    return [...raw, cfg.PairingNumber]
        .flatMap(v => String(v ?? '').split(','))
        .map(o => o.replace(/[^0-9]/g, '')).filter(Boolean)
}

const rateLimitMap = new Map()
const RATE_LIMIT_TTL_MS = 60 * 1000   // entry expired setelah 1 menit gak aktif

// Auto-sweep entry kedaluwarsa tiap 5 menit — cegah rateLimitMap numpuk
// di bot yg aktif lama (ribuan user beda-beda = ribuan entry)
setInterval(() => {
    const now = Date.now()
    for (const [k, ts] of rateLimitMap) {
        if (now - ts > RATE_LIMIT_TTL_MS) rateLimitMap.delete(k)
    }
}, 5 * 60 * 1000).unref()  // .unref() biar ga nahan process shutdown
function strip(jid = '') { return jid.split('@')[0] }

// Command yang WAJIB tetap bisa dipakai owner buat "menyelamatkan" bot
// (kalau antispam-nya kebablasan).
const WHITELIST_OWNER = new Set(['antispam', 'debug', 'grouponly', 'privateonly', 'restartfull', 'reload'])

/**
 * Rate limit PER COMMAND (permintaan owner 2026-12-14: "per user kah? kalo iya
 * ubah jadi per command").
 *
 * Dulu: key = nomor user → SATU command nge-block semua command lain.
 * Sekarang: key = `nomor:command` → cuma command YANG SAMA yang di-ignore kalau
 * dipanggil lagi < `AntiSpamRateLimit` ms. Command beda tetap jalan.
 *
 * CATATAN: dulu owner dikecualikan, makanya pas owner ngetes kelihatan
 * "nggak ngaruh". Sekarang owner ikut kena, KECUALI command penyelamat di
 * WHITELIST_OWNER (biar bisa matiin antispam sendiri).
 */
export function isRateLimited(msg) {
    const st = S()
    if (!st.AntiSpam || !msg.isCmd) return false
    // PESAN YANG DIEDIT nggak kena rate limit: user sengaja benerin command-nya
    // (owner 2026-12-14: "biar gw ga cape kalo error harus di salin").
    if (msg.edited) return false

    const cmd = String(msg.command ?? '').toLowerCase()
    if (msg.isOwner && WHITELIST_OWNER.has(cmd)) return false

    const num = strip(msg.sender)
    if (!num) return false
    if (!msg.isOwner && ownerNums().includes(num)) {
        // nomor config owner tetap dibebasin kalau bukan mode whitelist? →
        // owner sudah ditangani di atas; nomor owner lain (Owner array) dibebasin.
        return false
    }

    const key = `${num}:${cmd}`
    const now = Date.now()
    const last = rateLimitMap.get(key) ?? 0
    if (now - last < (st.AntiSpamRateLimit ?? 1000)) return true
    rateLimitMap.set(key, now)
    return false
}

export function resetSpam(number) { rateLimitMap.delete(strip(number)) }
export function clearRateLimitMap() { const n = rateLimitMap.size; rateLimitMap.clear(); return n }
