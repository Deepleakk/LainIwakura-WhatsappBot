/**
 * owner-store.js — daftar & penetapan owner.
 *
 * DESAINNYA (SECURITY — diubah 2026-10-20):
 *  • OTORITAS OWNER = config.ConfigBot.Bot.Owner + PairingNumber (config.json).
 *  • Field `owner` di database/lid-cache.json HANYA penanda tampilan/cache.
 *    TIDAK dipakai buat auth (eval/terminal/command owner). Alasan: data itu
 *    mutable — flag lama / propagasi bisa bikin LID orang lain naik jadi owner.
 *  • .addowner / .delowner sekarang nulis ke CONFIG (bukan cuma cache).
 *
 * Config Owner bisa string "628xx" atau array ["628xx","628yy"] (jadibot).
 */
import { getConfig, saveConfig, setConfigOwners } from './session-config.js'
import { cleanId, getAll, findByNumber, patchEntry } from './lid-cache.js'

// list nomor di config = toggle otomatis (flatten string/array + dedupe + clean)
export function getConfigOwnerNumbers() {
    const cfg = getConfig()?.ConfigBot?.Bot ?? {}
    const raw = Array.isArray(cfg.Owner) ? cfg.Owner : [cfg.Owner]
    return [...new Set(raw
        .flatMap(v => String(v ?? '').split(','))
        .map(v => cleanId(v.trim()))
        .filter(Boolean))]
}

// nomor/lid yang flag owner:true di lid-cache (otoritas sebenarnya)
export function getLidCacheOwnerNumbers() {
    const out = []
    for (const e of getAll()) {
        if (e?.owner !== true) continue
        if (e.number) out.push(cleanId(e.number))
        // lid cuma dipakai kalau bentuknya beneran LID (>=10 digit) — jangan
        // masukin lid pendek/junk ke daftar privilege
        const lid = cleanId(e.lid)
        if (lid && /^\d{10,}$/.test(lid)) out.push(lid)
    }
    return [...new Set(out.filter(Boolean))]
}

// daftar owner untuk AUTH (message.js isOwner, menampilkan menu, ban, owner.js).
// ⚠️ CONFIG ONLY — flag `owner` di lid-cache sengaja TIDAK diikutkan.
export function getOwnerNumbers() {
    return getConfigOwnerNumbers()
}

// nomor + LID owner (dari cache, buat filter aksi kayak muteguard/lockdown:
// mereka butuh bentuk LID, tapi daftar ownernya tetap dari config)
export function getOwnerLidSet() {
    const out = new Set()
    const nums = [...getConfigOwnerNumbers(), getPairingNumber()].filter(Boolean)
    for (const n of nums) {
        out.add(cleanId(n))
        const lid = cleanId(findByNumber(n)?.lid)
        if (lid) out.add(lid)
    }
    out.delete('')
    return out
}

// nomor bot (pairing) — gabisa dihapus jadi owner
export function getPairingNumber() {
    return cleanId(getConfig()?.ConfigBot?.Bot?.PairingNumber) || ''
}

/**
 * .addowner — daftarin nomor jadi owner di CONFIG (otoritas auth).
 * @returns {{ok:boolean, reason?:string, number?:string, lid?:string|null, name?:string}}
 */
export function addOwnerNumber(num) {
    const n = cleanId(num)
    if (!n) return { ok: false, reason: 'nomor kosong' }
    if (n === getPairingNumber()) return { ok: false, reason: 'nomor bot (PairingNumber)' }

    const cfgList = getConfigOwnerNumbers()
    if (cfgList.includes(n)) return { ok: false, reason: 'sudah owner' }

    const rec = findByNumber(n)
    if (!rec) {
        return { ok: false, reason: 'belum ada di lid-cache — orangnya harus pernah ke-record (chat dulu)' }
    }

    const cfg = getConfig()
    if (!cfg.ConfigBot) cfg.ConfigBot = {}
    if (!cfg.ConfigBot.Bot) cfg.ConfigBot.Bot = {}
    const rawOwner = cfg.ConfigBot.Bot.Owner
    const arr = (Array.isArray(rawOwner) ? rawOwner : [rawOwner])
        .flatMap(v => String(v ?? '').split(','))
        .map(v => v.trim())
        .filter(Boolean)
    arr.push(n)
    // 1 owner → STRING ("Owner": "628xx"), >1 → array (permintaan user)
    setConfigOwners(arr)

    // cache cuma penanda tampilan (TIDAK dipakai buat auth)
    if (rec.owner !== true) patchEntry(n, (e) => { e.owner = true })
    return { ok: true, number: rec.number ?? n, lid: rec.lid ?? null, name: rec.name || '' }
}

/**
 * .delowner — set flag owner:false di lid-cache. Kalau nomornya juga kedaftar di
 * config (toggle otomatis), dicabut dari config sekalian biar ga ke-flip balik.
 */
export function removeOwnerNumber(num) {
    const n = cleanId(num)
    if (!n) return { ok: false, reason: 'nomor kosong' }
    if (n === getPairingNumber()) return { ok: false, reason: 'nomor bot (PairingNumber)' }

    const cfgList = getConfigOwnerNumbers()
    const inCfg = cfgList.includes(n)
    const rec = findByNumber(n)
    if (!rec && !inCfg) return { ok: false, reason: 'bukan owner' }

    if (rec?.owner === true) patchEntry(n, (e) => { e.owner = false })
    if (inCfg) {
        // 1 owner → STRING, >1 → array
        setConfigOwners(cfgList.filter(x => x !== n))
    }
    return { ok: true, number: n, lid: rec?.lid ?? null, fromConfig: inCfg }
}
