/**
 * mention.js — penyusun daftar peserta buat TAG/MENTION.
 *
 * Kenapa dipisah: dulu tiap command grup nyusun sendiri (`tagall`, `hidetag`,
 * `hiddentag`, `antilink`, welcome) dan ada yang milih **LID** duluan, jadi:
 *   • mention jadi `@<lid>` semua (owner 2026-12-14: "tag sekarang manggil lid jir")
 *   • kalau LID-nya nggak punya nama di klien/cache → mention-nya nggak jadi tag
 *
 * Aturan sekarang: **PN (phoneNumber) dulu**, LID cuma fallback. Nama diambil
 * dari `displayName` peserta → cache lid → PushName, dan kalau nggak ada semua
 * tetap dikasih sesuatu (nomor) supaya mention-nya tidak gagal.
 *
 * Field peserta zapo: `{ jid, lid?, phoneNumber?, displayName?, isAdmin, isSuperAdmin }`
 */
import { cleanId, findByLid, findByNumber, numberToLid, lidToNumber } from '../handler/lid-cache.js'

const isLid = (jid) => /@lid$/i.test(String(jid ?? ''))
const isPn = (jid) => /@(s\.whatsapp\.net|c\.us)$/i.test(String(jid ?? ''))

/** Jid hasil peserta: `{ pn, lid }` (tanpa suffix). */
export function pisahJid(p = {}) {
    let pn = ''
    let lid = ''

    const kandidat = [p.phoneNumber, p.pn, p.number, p.jid, p.id]
    for (const k of kandidat) {
        const teks = String(k ?? '').trim()
        if (!teks) continue
        if (isPn(teks)) { if (!pn) pn = cleanId(teks); continue }
        if (isLid(teks)) { if (!lid) lid = cleanId(teks); continue }
        // TANPA suffix: `phoneNumber` zapo datang sebagai ANGKA polos
        const angka = cleanId(teks)
        if (angka && !pn) pn = angka
    }
    if (!lid && p.lid) lid = cleanId(p.lid)

    // Lengkapi dari cache: lid → nomor, nomor → lid
    if (!pn && lid) pn = lidToNumber(lid) || ''
    if (!lid && pn) lid = numberToLid(pn) || ''
    return { pn, lid }
}

/** Nama terbaik buat peserta (nggak pernah kosong). */
export function namaPeserta(p = {}, { pn, lid } = {}) {
    const kandidatNama = [
        p.displayName,
        p.notify,
        p.name,
        p.pushName,
        findByLid(lid)?.name,
        findByNumber(pn)?.name
    ]
    for (const n of kandidatNama) {
        const bersih = String(n ?? '').trim()
        if (bersih && !['User', 'Bot', 'undefined'].includes(bersih)) return bersih
    }
    return pn || lid || ''
}

/**
 * Ubah participants grup → daftar siap tag.
 * @returns {Array<{jid:string, mention:string, pn:string, lid:string, nama:string, isAdmin:boolean}>}
 *   `jid`     = jid yang dipakai buat `mentionedJid` (PN dulu)
 *   `mention` = teks `@…` yang ditulis di pesan (PN dulu)
 */
export function pesertaUntukTag(participants = []) {
    const out = []
    const sudah = new Set()
    for (const p of Array.isArray(participants) ? participants : []) {
        if (!p) continue
        const { pn, lid } = pisahJid(p)
        if (!pn && !lid) continue
        const jid = pn ? `${pn}@s.whatsapp.net` : `${lid}@lid`
        if (sudah.has(jid)) continue
        sudah.add(jid)
        out.push({
            jid,
            mention: `@${pn || lid}`,
            pn,
            lid,
            nama: namaPeserta(p, { pn, lid }),
            isAdmin: !!(p.isAdmin || p.isSuperAdmin)
        })
    }
    return out
}

/** Daftar jid buat `contextInfo.mentionedJid`. */
export function jidsMention(daftar = []) {
    return [...new Set(daftar.map((t) => t.jid).filter(Boolean))]
}

/** Daftar nomor/jid admin grup (buat "tag semua admin"). */
export function jidsAdmin(participants = []) {
    return pesertaUntukTag(participants).filter((t) => t.isAdmin)
}