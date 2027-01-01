/**
 * fetchuser.js — data user NUMPANG di database/lid-cache.json (satu file aja):
 *   { Rows, name, number, lid, Token, Premium, Banned, owner }
 * user.json udah DIHAPUS — 1 orang = 1 baris yang sama dipake lid-cache.
 * Field user di-backfill otomatis pas pertama kali diakses (entri lid-cache
 * lama yg cuma {name,number,lid} aman, field asing dipertahanin upsertLid).
 */

import { getConfig } from './session-config.js'
import { getAll, findByLid, findByNumber, numberToLid, cleanId, patchEntry } from './lid-cache.js'

const getTokenConfig = () => getConfig()?.ConfigBot?.Settings?.Token ?? { User: 1000, Premium: 1500, Owner: -1 }

// 1 nomor mancing di config — gunanya CUMA flip flag owner di lid-cache jadi
// true pas pertama nomor itu ke-record. Otoritas = flag di lid-cache.
function isOwnerNumber(num) {
    if (!num) return false
    try {
        const cfg = getConfig()
        const oField = cfg?.ConfigBot?.Bot?.Owner
        const owners = (Array.isArray(oField) ? oField : [oField])
            .flatMap(v => String(v ?? '').split(','))
            .map(x => cleanId(String(x).trim()))
            .filter(Boolean)
        const pairing = cleanId(cfg?.ConfigBot?.Bot?.PairingNumber)
        if (pairing) owners.push(pairing)
        return owners.includes(num)
    } catch { return false }
}

function dig(v) { return String(v ?? '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '') }

// Resolve input (PN / LID mentah / jid) -> { number, lid } via cache
function resolveId(raw) {
    const s = String(raw ?? '')
    const digits = dig(s)
    if (!digits) return { number: '', lid: '' }

    const looksLid = s.includes('@lid') || (findByLid(digits) && !findByNumber(digits))
    if (looksLid) {
        const entry = findByLid(digits)
        // SECURITY: JANGAN pernah jadikan LID sebagai "number". Dulu pas PN
        // blom ke-cache, digits (LID) dipakai jadi number → entri number===lid
        // yang bikin union-find dedupe salah-group orang + flag owner nyangkut.
        // Sekarang: kalo PN blom ada, number kosong (user entry blom dibuat).
        return { number: entry?.number ? dig(entry.number) : '', lid: digits }
    }
    // PN biasa — ambil LID-nya kalo udah pernah ke-cache
    return { number: digits, lid: numberToLid(digits) || '' }
}

export function upsertUser(number, patch = {}) {
    const { number: num, lid } = resolveId(number)
    if (!num && !lid) return null

    // Pakai patchEntry dari lid-cache — baca disk, nimpa 1 entry, tulis balik.
    // Jangan pakai saveAll() yang nulis ulang + dedupe (bisa ilang entry).
    const key = num || lid
    const result = patchEntry(key, (e) => {
        // backfill field lama
        if (e.Token === undefined) e.Token = getTokenConfig().User
        if (e.Premium === undefined) e.Premium = false
        if (e.Banned === undefined) e.Banned = false
        if (e.owner === undefined) e.owner = false
        // koin game (TIDAK ada topup — cuma dari menang game)
        if (e.koin === undefined) e.koin = 0
        if (lid && !e.lid) e.lid = lid
        if (num && !e.number) e.number = num
        // apply patch
        for (const [k, v] of Object.entries(patch)) {
            e[k] = v
        }
        // mancing: owner config → flip owner:true
        if (num && isOwnerNumber(num) && !e.owner) e.owner = true
    })

    return result
}

export function getUser(number) {
    const { number: num, lid } = resolveId(number)
    const db = getAll()
    if (num) {
        const e = db.find(x => x.number === num)
        if (e) return e
    }
    if (lid) {
        const e = db.find(x => x.lid === lid)
        if (e) return e
    }
    return null
}

// Rekam user tiap pesan (biar DB keisi kyk lid-cache, bukan cuma 1 nomor)
export function trackUser(number, lid = '') {
    return upsertUser(number, lid ? { lid } : {})
}

export function consumeToken(number, amount = 1) {
    const u = upsertUser(number)
    if (!u) return false
    if (u.Banned) return false
    if (u.Token === -1) return true
    if (u.Token < amount) return false
    upsertUser(number, { Token: u.Token - amount })
    return true
}

export function banUser(number, status = true) {
    return upsertUser(number, { Banned: status })
}
