/**
 * koin.js — sistem KOIN (mata uang game), nempel di user DB yang sudah ada.
 *
 * Kenapa di sini: data user bot ini numpang di `database/lid-cache.json`
 * (`{ Rows, name, number, lid, Token, Premium, Banned, owner, level, exp }`),
 * diakses lewat `lib/handler/fetchuser.js`. Koin jadi field baru `koin` di baris
 * yang SAMA — nggak bikin file DB baru, nggak bikin sistem paralel.
 *
 * ATURAN (permintaan owner 2026-12-13):
 *   • Koin CUMA didapat dari main game (mis. tebakkata/peragakanhewan 500–2500).
 *     TIDAK ADA topup, tidak ada beli koin.
 *   • Taruhan minimum: dadu 1.000, slot 5.000.
 *   • Koin `-1` = TAK TERBATAS (sama seperti konvensi `Token` buat owner).
 */
import { getUser, upsertUser } from '../handler/fetchuser.js'

export const TARUHAN_MIN_DADU = 1000
export const TARUHAN_MIN_SLOT = 5000
export const HADIAH_GAME_MIN = 500
export const HADIAH_GAME_MAX = 2500

/** Saldo koin user (0 kalau belum punya / belum terdaftar). */
export function getKoin(number) {
    const u = getUser(number)
    const n = Number(u?.koin ?? 0)
    return Number.isFinite(n) ? n : 0
}

/** Koin -1 = tak terbatas (owner). */
export function koinTakTerbatas(number) {
    return getKoin(number) === -1
}

/**
 * Tambah koin. Balikin saldo baru, atau null kalau user nggak dikenali.
 */
export function tambahKoin(number, jumlah) {
    const n = Math.trunc(Number(jumlah) || 0)
    if (!n) return getKoin(number)
    const u = upsertUser(number)
    if (!u) return null
    if (Number(u.koin) === -1) return -1
    const baru = Math.max(0, Number(u.koin ?? 0) + n)
    upsertUser(number, { koin: baru })
    return baru
}

/**
 * Potong koin (buat taruhan). Balikin `true` kalau berhasil, `false` kalau
 * saldo nggak cukup / user nggak dikenal. Nggak pernah bikin saldo negatif.
 */
export function potongKoin(number, jumlah) {
    const n = Math.trunc(Number(jumlah) || 0)
    if (n <= 0) return false
    const u = upsertUser(number)
    if (!u) return false
    if (Number(u.koin) === -1) return true
    const saldo = Number(u.koin ?? 0)
    if (saldo < n) return false
    upsertUser(number, { koin: saldo - n })
    return true
}

/** Cukup nggak saldonya buat taruhan sebesar ini? */
export function cukupKoin(number, jumlah) {
    return koinTakTerbatas(number) || getKoin(number) >= Math.trunc(Number(jumlah) || 0)
}

/** Hadiah acak buat pemenang game (500–2500). */
export function hadiahGameAcak() {
    const jarak = HADIAH_GAME_MAX - HADIAH_GAME_MIN + 1
    return HADIAH_GAME_MIN + Math.floor(Math.random() * jarak)
}

/** Format angka gaya Indonesia: 12500 → "12.500". */
export function formatKoin(n) {
    const v = Math.trunc(Number(n) || 0)
    if (v === -1) return '∞'
    return v.toLocaleString('id-ID')
}