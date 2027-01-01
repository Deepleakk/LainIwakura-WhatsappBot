/**
 * anti-warn.js — satu pintu PENALTY WARN untuk handler anti
 * (`antilink`, `antiloud`, `antitoxic`).
 *
 * Owner (2026-12-16): tiap anti punya flag `-warn:<n>`; `0` = TANPA penalty
 * (pesannya tetap dihapus, cuma nggak nambah warn). Default 1.
 * Alasan: "terapkan juga ke antilink biar nggak selalu kena penalty".
 *
 * Aturan mainnya sama dengan warn manual (`lib/function/warn-aksi.js`):
 *   • total penalty >= Maxwarn grup → KICK otomatis, lalu entri direset
 *   • admin grup dilindungi `adminProtected()` (dipanggil handler masing-masing)
 *   • kalau penalty 0, `addWarn` TIDAK dipanggil sama sekali — bukan dipanggil
 *     dengan 0, karena `addWarn` menaikkan nilai <= 0 jadi 1.
 */
import { getGroup } from './groupfetch.js'
import { addWarn, resetWarn, maxWarnOf } from './warnstore.js'
import { logError } from './log.js'

/** Batasi penalty ke 0..99; nilai aneh → pakai bawaan. */
export const penaltyAnti = (nilai, bawaan = 1) => {
    const n = Number(nilai)
    if (!Number.isFinite(n) || n < 0) return bawaan
    return Math.min(99, Math.floor(n))
}

/** teks status buat command: "warn +1" / "warn mati" */
export const teksPenalty = (n) => {
    const p = penaltyAnti(n)
    return p > 0 ? `warn +${p}` : 'warn mati'
}

/** JID untuk removeParticipants: LID polos harus dikasih akhiran @lid. */
export const jidKick = (lid) => {
    const s = String(lid ?? '').trim()
    if (!s) return ''
    return s.includes('@') ? s : `${s}@lid`
}

async function kick(msg, lid) {
    const jid = jidKick(lid)
    if (!jid) return false
    try {
        await msg.client.group.removeParticipants(msg.from, [jid])
        return true
    } catch (err) {
        logError('[anti-warn] kick gagal', String(err?.message ?? err))
        return false
    }
}

/**
 * Terapkan penalty warn untuk satu pelanggaran.
 *
 * @param {object} msg
 * @param {object} opsi
 * @param {string} opsi.lid LID/nomor pelaku
 * @param {number} [opsi.penalty] dari setelan grup (0 = tanpa penalty)
 * @param {string} [opsi.alasan] label yang dicatat di daftar warn
 * @returns {Promise<{dilewati:boolean, teks:string, total:number, maxwarn:number, kicked:boolean}>}
 */
export async function terapkanWarnAnti(msg, { lid = '', penalty = 1, alasan = '' } = {}) {
    const maxwarn = maxWarnOf(getGroup(msg?.from))
    const p = penaltyAnti(penalty)
    const kosong = { dilewati: true, teks: '', total: 0, maxwarn, kicked: false }
    if (p <= 0 || !String(lid ?? '').trim()) return kosong

    const r = addWarn(msg.from, lid, { alasan, penalty: p })
    if (!r.ok) return kosong

    if (r.maxReached) {
        const kicked = await kick(msg, lid)
        resetWarn(msg.from, lid)
        return {
            dilewati: false,
            teks: kicked
                ? `warn ${r.total}/${r.maxwarn} — member di-kick`
                : `warn ${r.total}/${r.maxwarn} — kick GAGAL, cek admin bot`,
            total: r.total,
            maxwarn: r.maxwarn,
            kicked
        }
    }

    return { dilewati: false, teks: `warn ${r.total}/${r.maxwarn}`, total: r.total, maxwarn: r.maxwarn, kicked: false }
}

export default { penaltyAnti, teksPenalty, jidKick, terapkanWarnAnti }