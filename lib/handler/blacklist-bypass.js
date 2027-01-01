/**
 * blacklist-bypass.js — izin kirim PER-PESAN buat grup yang di-blacklist.
 *
 * MASALAH LAMA (dilaporkan owner 2026-12-12): bypass-nya window 8 DETIK per
 * grup (`Map<jid, timestamp>`). Command owner yang butuh > 8 detik (downloader,
 * AI, TTS, fetch grup) kehilangan izin DI TENGAH JALAN → balasannya diblok
 * socket. Hasilnya kelihatan acak: "ada command yang mau ngirim, ada yang nggak"
 * — padahal bedanya cuma LAMA prosesnya.
 *
 * SEKARANG: LEASE per pesan owner, bukan timer.
 *   - `openBypass(jid)` sebelum dispatch → lease kebuka.
 *   - fungsi `release()` dari openBypass dipanggil di `finally` setelah dispatch
 *     kelar → lease ditutup, sepanjang APAPUN command-nya (nggak ada expiry).
 *   - setelah ditutup masih ada GRACE (default 20 dtk) buat send yang
 *     di-fire-and-forget sama command-nya (mis. `send(...)` tanpa `await`).
 *
 * Lease-nya reentrant (hitung), jadi dua pesan owner barengan di grup yang sama
 * nggak saling nutup.
 */

import { logBox, logWarn } from './log.js'

const GRACE_MS = Number(process.env.BLACKLIST_GRACE_MS ?? 20000)
const LEASE_MAX_MS = Number(process.env.BLACKLIST_LEASE_MAX_MS ?? 30 * 60 * 1000)
const DROP_LOG_MS = 60000

const leases = new Map() // groupJid -> { count, openedAt, sameAt, closedAt, ids:Set }
const dropLogAt = new Map() // groupJid -> ts log terakhir

/**
 * Buka lease buat grup `jid`. Balikin fungsi `release()` — WAJIB dipanggil
 * (pakai `finally`) supaya lease-nya nggak nyangkut kebuka.
 */
export function openBypass(jid, { msgId } = {}) {
    if (!jid) return () => {}
    let l = leases.get(jid)
    if (!l) {
        l = { count: 0, openedAt: Date.now(), closedAt: 0, ids: new Set() }
        leases.set(jid, l)
    }
    l.count += 1
    l.closedAt = 0
    if (msgId) {
        l.ids.add(msgId)
        if (l.ids.size > 50) l.ids.clear()
    }
    let released = false
    const release = () => {
        if (released) return
        released = true
        closeBypass(jid)
    }
    release.__jid = jid
    release.__msgId = msgId
    return release
}

/** Tutup satu lease (satu pesan owner selesai diproses). */
export function closeBypass(jid) {
    const l = leases.get(jid)
    if (!l) return
    l.count = Math.max(0, l.count - 1)
    if (l.count === 0) l.closedAt = Date.now()
}

/**
 * Boleh kirim ke grup blacklist sekarang?
 * true kalau masih ada lease aktif, atau masih di dalam GRACE setelah ditutup.
 */
export function isBypassOpen(jid) {
    const l = leases.get(jid)
    if (!l) return false
    const now = Date.now()
    if (l.count > 0) {
        // jaring pengaman: lease yang nggak pernah ditutup (dispatch nge-hang)
        // jangan buka pintu selamanya.
        if (now - l.openedAt > LEASE_MAX_MS) {
            logWarn(`[blacklist-bypass] lease ${jid} nyangkut > ${Math.round(LEASE_MAX_MS / 60000)} menit — dipaksa tutup`)
            l.count = 0
            l.closedAt = now - GRACE_MS - 1
            return false
        }
        return true
    }
    return now - l.closedAt <= GRACE_MS
}

/** Info lease satu grup — dipakai tes & debugging manual. */
export function bypassStatus(jid) {
    const l = leases.get(jid)
    if (!l) return { open: false, count: 0, graceLeftMs: 0, ids: [] }
    const now = Date.now()
    const open = isBypassOpen(jid)
    return {
        open,
        count: l.count,
        openedAt: l.openedAt,
        graceLeftMs: l.count > 0 ? 0 : Math.max(0, GRACE_MS - (now - l.closedAt)),
        ids: [...l.ids]
    }
}

/** Catat (throttled) kalau ada send yang diblok — biar "aneh"nya kelihatan di log. */
export function catatDropBlacklist(jid) {
    const now = Date.now()
    if (now - (dropLogAt.get(jid) ?? 0) < DROP_LOG_MS) return
    dropLogAt.set(jid, now)
    logBox('Blacklist', [`. send ke ${jid} dibuang — grup blacklist, bukan balasan owner`])
}

/** Kosongkan semua lease (buat tes). */
export function resetBypass() {
    leases.clear()
    dropLogAt.clear()
}

// cleanup berkala biar map-nya nggak numpuk
const timer = setInterval(() => {
    const now = Date.now()
    for (const [jid, l] of leases) {
        if (l.count === 0 && now - l.closedAt > GRACE_MS) leases.delete(jid)
    }
    for (const [jid, ts] of dropLogAt) {
        if (now - ts > DROP_LOG_MS) dropLogAt.delete(jid)
    }
}, 30000)
if (timer.unref) timer.unref()
