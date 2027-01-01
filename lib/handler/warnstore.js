/**
 * warnstore.js — penyimpanan warning per-grup di database/group.json.
 *
 * Field di group.json (per grup):
 *   Maxwarn   : 5                              (batas total penalty — ANGKA 1..100)
 *   warnedLid : [ { lid, penalty, alasan } ]   (1 lid = 1 entri)
 *
 * Aturan (kesepakatan):
 *   • add   → penalty ditambah (default 1), alasan di-append
 *   • del   → kurangi penalty (default 1); penalty <= 0 → entri dihapus
 *   • reset → hapus entri lid itu; reset(groupJid) tanpa lid = hapus SEMUA
 *   • kalau total penalty >= Maxwarn → `maxReached` true (pemanggil yg kick)
 */
import { getGroup, updateGroup } from './groupfetch.js'
import { cleanId } from './lid-cache.js'

/**
 * Admin dilindungi atau nggak — SATU sumber kebenaran buat warn/kick/anti-*.
 *   Admingetwarned true  → admin KENA warn/kick/anti (ga bebas)
 *   Admingetwarned false → admin BEBAS (boleh dmsg/fmsg/anti lain)
 */
export const adminProtected = (g, isAdmin) => !!isAdmin && !(g?.Admingetwarned === true)

export const maxWarnOf = (g) => {
    const n = parseInt(g?.Maxwarn ?? '5', 10)
    return Number.isFinite(n) && n > 0 ? n : 5
}

export const totalPenalty = (list = []) =>
    (Array.isArray(list) ? list : []).reduce((a, e) => a + (Number(e?.penalty) || 0), 0)

export function listWarns(groupJid) {
    const list = getGroup(groupJid)?.warnedLid
    return Array.isArray(list) ? list.map((e) => ({ ...e })) : []
}

export function getWarn(groupJid, lid) {
    const id = cleanId(lid)
    return listWarns(groupJid).find((e) => cleanId(e?.lid) === id) ?? null
}

function save(groupJid, list) {
    updateGroup(groupJid, { warnedLid: list })
    const g = getGroup(groupJid) ?? {}
    return {
        list,
        total: totalPenalty(list),
        maxwarn: maxWarnOf(g),
        get maxReached() { return this.total >= this.maxwarn }
    }
}

/** {ok, reason?, entry?, total, maxwarn, maxReached} */
export function addWarn(groupJid, lid, { alasan = '', penalty = 1 } = {}) {
    const id = cleanId(lid)
    if (!id) return { ok: false, reason: 'lid kosong' }
    const add = Number(penalty) > 0 ? Math.floor(Number(penalty)) : 1
    const list = listWarns(groupJid)
    const i = list.findIndex((e) => cleanId(e?.lid) === id)
    let entry
    if (i >= 0) {
        const lama = list[i]
        entry = {
            ...lama,
            penalty: (Number(lama.penalty) || 0) + add,
            alasan: alasan ? (lama.alasan ? `${lama.alasan} | ${alasan}` : alasan) : (lama.alasan ?? '-')
        }
        list[i] = entry
    } else {
        entry = { lid: id, penalty: add, alasan: alasan || '-' }
        list.push(entry)
    }
    const st = save(groupJid, list)
    return { ok: true, entry, total: st.total, maxwarn: st.maxwarn, maxReached: st.total >= st.maxwarn }
}

/** kurangi penalty; habis → entri dibuang */
export function delWarn(groupJid, lid, { penalty = 1 } = {}) {
    const id = cleanId(lid)
    if (!id) return { ok: false, reason: 'lid kosong' }
    const kurang = Number(penalty) > 0 ? Math.floor(Number(penalty)) : 1
    const list = listWarns(groupJid)
    const i = list.findIndex((e) => cleanId(e?.lid) === id)
    if (i < 0) return { ok: false, reason: 'lid itu ga ada di daftar warn' }
    const sisa = (Number(list[i].penalty) || 0) - kurang
    if (sisa <= 0) list.splice(i, 1)
    else list[i] = { ...list[i], penalty: sisa }
    const st = save(groupJid, list)
    return { ok: true, sisa: Math.max(0, sisa), total: st.total, maxwarn: st.maxwarn }
}

/** reset 1 lid; tanpa lid = hapus semua */
export function resetWarn(groupJid, lid = null) {
    const list = listWarns(groupJid)
    if (!lid) {
        const jml = list.length
        const st = save(groupJid, [])
        return { ok: true, dihapus: jml, total: st.total, maxwarn: st.maxwarn }
    }
    const id = cleanId(lid)
    const next = list.filter((e) => cleanId(e?.lid) !== id)
    const st = save(groupJid, next)
    return { ok: list.length !== next.length, dihapus: list.length - next.length, total: st.total, maxwarn: st.maxwarn }
}
