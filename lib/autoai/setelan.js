/**
 * setelan.js — switch autoai PER GRUP (group.json).
 *
 * `.autoai on global` BUKAN ngubah config.json: dia nge-set `AutoAI: true`
 * di SEMUA grup (group.json), satu kali nulis file. Jadi sumber kebenaran
 * cuma `group.json` → `AutoAI` per grup.
 *
 * API:
 *   autoaiAktif(group)      → boolean (group.AutoAI)
 *   setSemuaGrupAktif(v)    → { ok, jumlah } (group.json, semua grup)
 *   semuaGrupAktif()        → true kalau SEMUA grup AutoAI:true
 *   jumlahGrupAktif()       → jumlah grup yg AutoAI:true
 *
 * CATATAN: dulu global disimpen di config.json (`ConfigBot.AutoAI.Global`).
 * Sekarang field itu DIHAPUS — sumber kebenaran cuma group.json `AutoAI`.
 */

import { getAllGroups, updateAllGroups } from '../handler/groupfetch.js'

/** autoai efektif di grup ini? */
export function autoaiAktif(group) {
    return !!group?.AutoAI
}

/** nyalain/matiin AutoAI di SEMUA grup (group.json, sekali tulis) */
export function setSemuaGrupAktif(v) {
    return updateAllGroups({ AutoAI: !!v })
}

export function jumlahGrupAktif() {
    try { return getAllGroups().filter((g) => !!g.AutoAI).length } catch { return 0 }
}

export function semuaGrupAktif() {
    try {
        const semua = getAllGroups()
        return semua.length > 0 && semua.every((g) => !!g.AutoAI)
    } catch {
        return false
    }
}

export default {
    autoaiAktif, setSemuaGrupAktif, semuaGrupAktif, jumlahGrupAktif
}
