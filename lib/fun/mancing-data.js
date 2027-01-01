/**
 * mancing-data.js — loader + rumus bersama buat `mancing` / `rod` / `bait`.
 *
 * Semua katalog ada di JSON `lib/fun/`:
 *   hasilmancing.json → ikan (+ `rarity` bobot undian, `umpanfavorit`, `anomali`)
 *   umpan.json        → umpan (+ `hoki` = persen bonus bobot/peluang ikan bagus)
 *   rod.json          → alat (+ `batasBobot`; `-1` = infinite, buat devrod)
 *
 * Inventory user (rod yang dipakai, umpan yang dipakai, stok umpan) disimpan di
 * **entry lid-cache** user: `rod`, `bait`, `umpan: {nama: jumlah}`.
 */
import { readFileSync } from 'node:fs'
import { getConfig } from '../handler/session-config.js'

const baca = (nama) => JSON.parse(readFileSync(new URL(`./${nama}.json`, import.meta.url), 'utf-8'))

export const KATALOG_IKAN = baca('hasilmancing')
export const KATALOG_UMPAN = baca('umpan')
export const KATALOG_ROD = baca('rod')

export const ROD_DEV = 'devrod'
export const BAIT_DEV = 'devbait'
export const ROD_DEFAULT = ROD_DEV          // owner/developer: default devrod (infinite)
export const BAIT_DEFAULT = BAIT_DEV        // owner/developer: default devbait (+90 hoki)
// member biasa: rod paling dasar, umpan harus dibeli sendiri
export const ROD_MEMBER = 'kayu-butut'

export const PELUANG_SAMPAH = 0.22
// iwak tempek: dulu 12% (kegampangan). Sekarang 1% DAN cuma kalau umpannya golden/devbait.
export const PELUANG_ANOMALI = 0.01
export const MAKS_KOIN_ANOMALI = 999_999_999
export const MAKS_TOKEN_ANOMALI = 999_999

/** Hadiah anomali: acak sampai batas maksimal (owner 2026-12-15). */
export function hadiahAnomali() {
    const koin = Math.floor(Math.random() * MAKS_KOIN_ANOMALI) + 1
    const token = Math.floor(Math.random() * MAKS_TOKEN_ANOMALI) + 1
    return { koin, token }
}

/**
 * Dev item (devrod / devbait) CUMA buat owner/developer.
 * Owner = nomor di config (Owner array / PairingNumber) ATAU flag `owner` di
 * entry user. Member biasa harus pakai rod/umpan normal.
 */
export function bolehDev(userId, entry = null) {
    try {
        const cfg = getConfig?.()
        const oField = cfg?.ConfigBot?.Bot?.Owner
        const owners = (Array.isArray(oField) ? oField : [oField])
            .flatMap((v) => String(v ?? '').split(','))
            .map((x) => String(x).replace(/[^0-9]/g, ''))
            .filter(Boolean)
        const pairing = String(cfg?.ConfigBot?.Bot?.PairingNumber ?? '').replace(/[^0-9]/g, '')
        if (pairing) owners.push(pairing)
        const id = String(userId ?? '').replace(/[^0-9]/g, '')
        if (id && owners.includes(id)) return true
    } catch { /* lanjut cek flag */ }
    return entry?.owner === true
}

export const cariUmpan = (nama) => KATALOG_UMPAN.find((u) => u.nama.toLowerCase() === String(nama ?? '').trim().toLowerCase())
export const cariRod = (nama) => KATALOG_ROD.find((r) => r.nama.toLowerCase() === String(nama ?? '').trim().toLowerCase())
export const ikanBiasa = () => KATALOG_IKAN.filter((i) => !i.sampah && !i.anomali)
export const ikanAnomali = () => KATALOG_IKAN.filter((i) => i.anomali)
export const ikanSampah = () => KATALOG_IKAN.filter((i) => i.sampah)
export const umpanTermahal = () => [...KATALOG_UMPAN].filter((u) => !u.dev).sort((a, b) => b.harga - a.harga)[0]

/** "2.3-4.5Kg" → {min,max} (hati-hati tanda '-' jangan kebaca minus). */
export function bacaRange(teks) {
    const raw = String(teks ?? '').replace(/,/g, '.')
    const pasangan = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/.exec(raw)
    if (pasangan) {
        const a = Number(pasangan[1]) || 0
        const b = Number(pasangan[2]) || 0
        return { min: Math.min(a, b), max: Math.max(a, b) }
    }
    const satu = Number((raw.match(/\d+(?:\.\d+)?/) ?? ['0'])[0]) || 0
    return { min: satu, max: satu }
}

/** Harga per kg: interpolasi linear bobot → range harga. */
export function hargaJual(item, bobot) {
    const b = bacaRange(item?.bobot)
    const p = bacaRange(item?.price)
    if (!b.max || b.max === b.min) return Number(p.max.toFixed(1))
    const rasio = Math.min(1, Math.max(0, (Number(bobot) - b.min) / (b.max - b.min)))
    return Number((p.min + rasio * (p.max - p.min)).toFixed(1))
}

/**
 * Bobot acak dalam range + bonus hoki (persen). Hoki bikin bobot naik,
 * tapi tetap dipotong di batas max ikan.
 */
export function bobotAcak(item, hoki = 0) {
    const { min, max } = bacaRange(item?.bobot)
    const dasar = min + Math.random() * (max - min)
    const bonus = dasar * (1 + Math.max(0, Number(hoki) || 0) / 100)
    return Number(Math.min(max, Math.max(min, bonus)).toFixed(1))
}

/**
 * Pilih ikan berbobot `rarity` (makin gede makin sering) — hoki bikin peluang
 * naik kelas: dengan chance hoki/2 persen, undian dibatasi ke ikan LANGKA.
 */
/** Bonus chance kalau umpan yang dipakai = `umpanfavorit` ikan itu (+47%). */
export const BONUS_UMPAN_FAVORIT = 1.47

/** Tier kelangkaan dari rarity: 3=epik, 2=langka, 1=sedang, 0=umum */
export function tierIkan(item) {
    const r = Number(item?.rarity) || 1
    if (r <= 5) return 3
    if (r <= 30) return 2
    if (r <= 80) return 1
    return 0
}

export const LABEL_TIER = ['umum', 'sedang', 'langka', 'epik']

/**
 * Pengali hoki PER TIER. Dulu hoki cuma "45% chance masuk separuh tersangka
 * langka" — di kolam 220 ikan efeknya nyaris nol (62% tetap ikan umum).
 * Sekarang hoki nge-boost tier secara eksponensial:
 *   hoki +90 → sedang ×1.9 · langka ×3.7 · epik ×9.1
 */
export const BOOST_TIER = [0, 1, 3, 9]

/** bobot undian satu ikan: rarity × bonus umpan favorit × boost tier dari hoki. */
export function bobotUndian(item, umpan = '', hoki = 0) {
    const dasar = Math.max(1, Number(item?.rarity) || 1)
    const h = Math.max(0, Number(hoki) || 0) / 100
    const boost = 1 + h * (BOOST_TIER[tierIkan(item)] ?? 0)
    const cocok = String(item?.umpanfavorit ?? '').toLowerCase() === String(umpan ?? '').toLowerCase()
    return dasar * boost * (cocok ? BONUS_UMPAN_FAVORIT : 1)
}

/**
 * Pilih ikan berbobot `rarity` (makin gede makin sering).
 *   • `umpan` = nama umpan aktif → ikan yang `umpanfavorit`-nya sama dapat
 *     bonus chance **+47%** (bukan syarat: ikan tetap bisa didapat tanpa itu).
 *   • `hoki` = bonus umpan: dengan chance hoki/2 persen undian dibatasi ke
 *     separuh ikan paling langka.
 */
export function pilihIkan(daftar, hoki = 0, umpan = '') {
    const isi = (daftar ?? []).filter(Boolean)
    if (!isi.length) return null
    const h = Math.max(0, Number(hoki) || 0)
    const total = isi.reduce((n, i) => n + bobotUndian(i, umpan, h), 0)
    let r = Math.random() * total
    for (const i of isi) {
        r -= bobotUndian(i, umpan, h)
        if (r <= 0) return i
    }
    return isi[isi.length - 1]
}

/** batas bobot rod; `-1` = infinite */
export const batasRod = (rod) => (Number(rod?.batasBobot) < 0 ? Infinity : Number(rod?.batasBobot) || 0)

/** bobot ditulis rapi: 6.312.877,4 */
export const formatKg = (n) => Number(n).toLocaleString('id-ID', { maximumFractionDigits: 1 })

export default {
    KATALOG_IKAN, KATALOG_UMPAN, KATALOG_ROD,
    cariUmpan, cariRod, ikanBiasa, ikanAnomali, ikanSampah, umpanTermahal,
    bacaRange, hargaJual, bobotAcak, pilihIkan, bobotUndian, tierIkan, LABEL_TIER, BONUS_UMPAN_FAVORIT, batasRod, formatKg, hadiahAnomali
}
