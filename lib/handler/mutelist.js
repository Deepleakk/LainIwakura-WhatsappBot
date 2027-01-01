/**
 * mutelist.js — daftar orang yang dibungkam per grup (group.json).
 *
 *   MuteLid     : [ { lid, at, by } ]  → pesan mereka DIHAPUS PAKE dmsg (senyap)
 *   BungkamAll  : true/false           → semua orang dibungkam (termasuk admin),
 *                                        KECUALI owner
 *
 * Dipakai commands/group/{mute,unmute}.js, commands/owner/bungkam.js, dan
 * lib/handler/muteguard.js (yg ngehapus pesannya).
 * Catatan: field lama `Mute` itu beda — itu buat mutihin BOT di grup.
 */
import { getGroup, updateGroup } from './groupfetch.js'
import { cleanId } from './lid-cache.js'

export const listMuted = (groupJid) => {
    const l = getGroup(groupJid)?.MuteLid
    return Array.isArray(l) ? l.map((e) => (typeof e === 'string' ? { lid: cleanId(e) } : { ...e })) : []
}

export const isMuted = (groupJid, lid) => {
    const id = cleanId(lid)
    return !!id && listMuted(groupJid).some((e) => cleanId(e.lid) === id)
}

export const isBungkamAll = (groupJid) => getGroup(groupJid)?.BungkamAll === true

const save = (groupJid, list) => { updateGroup(groupJid, { MuteLid: list }); return list }

/** tambah 1 lid (kalau udah ada → ok:false 'udah dibungkam') */
export function addMuted(groupJid, lid, { by = '' } = {}) {
    const id = cleanId(lid)
    if (!id) return { ok: false, reason: 'lid kosong' }
    const list = listMuted(groupJid)
    if (list.some((e) => cleanId(e.lid) === id)) return { ok: false, reason: 'udah dibungkam', total: list.length }
    list.push({ lid: id, at: Date.now(), by: cleanId(by) || undefined })
    save(groupJid, list)
    return { ok: true, lid: id, total: list.length }
}

export function removeMuted(groupJid, lid) {
    const id = cleanId(lid)
    const list = listMuted(groupJid)
    const next = list.filter((e) => cleanId(e.lid) !== id)
    if (next.length === list.length) return { ok: false, reason: 'lid itu ga ada di daftar bungkam', total: list.length }
    save(groupJid, next)
    return { ok: true, lid: id, total: next.length }
}

export function clearMuted(groupJid) {
    const n = listMuted(groupJid).length
    save(groupJid, [])
    return { ok: true, dihapus: n }
}

export function setBungkamAll(groupJid, on) {
    updateGroup(groupJid, { BungkamAll: !!on })
    return { ok: true, BungkamAll: !!on }
}
