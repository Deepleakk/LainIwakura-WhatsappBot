/**
 * nsfw.js — satu sumber buat filter kategori/command NSFW per grup.
 *
 * Aturan:
 *   • group.json menyimpan `Nsfw` (default false) — diatur lewat `.nsfw on/off`.
 *   • Kategori `nsfw` dan command ber-`Category: ['nsfw']` HANYA boleh tampil
 *     di menu/allmenu/cate kalau grup itu Nsfw = true.
 *   • Eksekusi command nsfw juga diblokir kalau grup belum mengaktifkan.
 *
 * Private chat / jid tanpa grup → dianggap NONAKTIF (aman).
 */
import { getGroup } from './groupfetch.js'

export const KATEGORI_NSFW = 'nsfw'

/** NSFW aktif di grup ini? (group.json → Nsfw === true) */
export function nsfwAktif(jid) {
    if (!jid) return false
    try {
        return getGroup(String(jid))?.Nsfw === true
    } catch {
        return false
    }
}

/**
 * Boleh pakai NSFW di KONTEKS pesan ini?
 *   • grup  → ikut setelan grup (group.json Nsfw; default off)
 *   • privat → BOLEH seperti command biasa (ga ada setelan grup di DM)
 */
export function nsfwBoleh(msg) {
    if (!msg) return false
    if (msg.isGroup) return nsfwAktif(msg.from)
    return true
}

/** command ini termasuk NSFW? (Category memuat 'nsfw' atau meta.Nsfw true) */
export function commandNsfw(meta) {
    if (!meta) return false
    if (meta.Nsfw === true) return true
    const cats = Array.isArray(meta.Category) ? meta.Category : (meta.Category ? [meta.Category] : [])
    return cats.some((c) => String(c).toLowerCase() === KATEGORI_NSFW)
}

/** kategori ini harus disembunyikan di grup ini? */
export function kategoriDisembunyikan(kategori, aktif) {
    return !aktif && String(kategori ?? '').toLowerCase() === KATEGORI_NSFW
}

export default { KATEGORI_NSFW, nsfwAktif, commandNsfw, kategoriDisembunyikan }
