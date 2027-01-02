/**
 * respond-delay.js — jeda sebelum bot membalas pesan.
 *
 * Permintaan owner (2 Jan 2027): balasan bot sekarang INSTAN dan itu "bahaya"
 * (kelihatan kayak bot). Setting di config.json → ConfigBot.Settings:
 *   - "respondspeed": true/false      true = pakai delay · false = instant
 *   - "respondtimespeed": "700ms"     durasi delay (dibaca dari "700ms"/"700"/"1s")
 * Delay minimal 500ms (kebijakan owner). Diatur lewat command `respondspeed`
 * (`.respondspeed on|off|-delay:700ms`).
 *
 * Dipakai: lib/handler/message.js (msg.reply) + autorespond.js (respon chat).
 */
import { getConfig } from './session-config.js'

const MIN_MS = 500
const DEFAULT_MS = 700

/**
 * Parse teks durasi jadi milidetik (belum di-clamp).
 * "700ms" / "700" / "1s" / "1.5s" / "1,5 detik" → angka ms · invalid → NaN.
 */
export function parseDurasiRespond(mentah) {
    const teks = String(mentah ?? '').trim().toLowerCase()
    if (!teks) return NaN
    const m = teks.match(/^(\d+(?:[.,]\d+)?)\s*(ms|msec|s|sec|detik|d)?$/)
    if (!m) return NaN
    const angka = Number(m[1].replace(',', '.'))
    if (!Number.isFinite(angka) || angka < 0) return NaN
    const satuan = m[2] || 'ms'
    const ms = satuan === 'ms' || satuan === 'msec' ? angka : angka * 1000
    return Math.round(ms)
}

/** "700ms" / "700" / 700 / "1s" → angka ms. Min 500, fallback 700. */
export function durasiRespond() {
    const mentah = getConfig()?.ConfigBot?.Settings?.respondtimespeed ?? DEFAULT_MS
    const angka = parseDurasiRespond(mentah)
    return Math.max(MIN_MS, Number.isFinite(angka) ? angka : DEFAULT_MS)
}

/** true = delay aktif (respondspeed !== false; key hilang = aktif). */
export function respondDelayAktif() {
    return getConfig()?.ConfigBot?.Settings?.respondspeed !== false
}

/** Tunggu sesuai konfigurasi. Aman dipanggil di jalur reply mana pun. */
export async function tungguRespond() {
    try {
        if (!respondDelayAktif()) return
        await new Promise((r) => setTimeout(r, durasiRespond()))
    } catch {
        /* config rusak → jangan bikin balasan mati */
    }
}

export const RESPOND_MIN_MS = MIN_MS
export const RESPOND_DEFAULT_MS = DEFAULT_MS

export default {
    parseDurasiRespond, durasiRespond, respondDelayAktif, tungguRespond,
    RESPOND_MIN_MS, RESPOND_DEFAULT_MS
}
