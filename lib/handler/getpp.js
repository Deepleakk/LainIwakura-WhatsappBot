/**
 * getpp.js — ambil foto profil WhatsApp via zapo-js
 * client.profile.getProfilePicture(jid, tipe) → { url, directPath, id, type }
 *
 * KUALITAS: default sekarang varian 'image' (HD/gede), BUKAN 'preview'
 * (thumbnail kecil "burik"). Kalau HD ga tersedia → fallback 'preview'.
 * Semua command yang lewat sini (.getpp/.showpp/dl) otomatis dapat yang HD.
 *
 * CACHE (kenapa perlu): orang yg PP-nya KOSONG bikin tiap command nanya ulang
 * ke WA — getpp/canvasfakechat jadi lama ("nyariin terus"). Sekarang:
 *   • hasil ADA PP  → di-cache 5 menit (buffer-nya sekalian, ga download ulang)
 *   • hasil GA ADA  → di-cache 2 menit (negative cache)
 *   • query metadata dikasih timeout 6s biar ga ngegantung, dan hasil timeout
 *     TIDAK di-cache (biar bisa dicoba lagi).
 */
import { fetchBinary } from '../function/net-v4.js'

const TTL_HIT = 5 * 60_000
const TTL_NEG = 2 * 60_000
const MAX_CACHE = 500
const QUERY_TIMEOUT = 6000

const cache = new Map() // jid → { buf?, url?, neg, at }

export function clearPpCache() { cache.clear() }
export function ppCacheSize() { return cache.size }

function getCached(key) {
    const e = cache.get(key)
    if (!e) return null
    if (Date.now() - e.at > (e.neg ? TTL_NEG : TTL_HIT)) { cache.delete(key); return null }
    return e
}

function setCached(key, val) {
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value)
    cache.set(key, { ...val, at: Date.now() })
}

function withTimeout(promise, ms, what) {
    let timer
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timeout ${ms}ms`)), ms); timer.unref?.() })
    ]).finally(() => clearTimeout(timer))
}

// VARIAN PP: 'image' = versi HD (gede, jelas), 'preview' = thumbnail kecil
// ("burik"). Urutan penting: HD dulu, baru fallback ke preview kalau HD ga
// tersedia (mis. privacy / foto cuma bisa preview).
const VARIAN_PP = ['image', 'preview']

// bisa THROW (timeout/error) — beda dgn "user ga punya PP" (return null)
async function queryUrl(client, jid) {
    for (const tipe of VARIAN_PP) {
        try {
            const result = await client.profile.getProfilePicture(jid, tipe)
            if (result?.url) return { ...result, tipe }
            if (result?.directPath) return { ...result, url: `https://mmg.whatsapp.net${result.directPath}`, tipe }
            // hasil KOSONG dari varian pertama = user emang GA punya PP → stop
            // (jangan nanya varian kedua, biar ga 2x query tiap user tanpa PP)
            return null
        } catch {
            // varian ini error (mis. HD ga didukung) → coba varian berikutnya
        }
    }
    return null
}

/**
 * Ambil URL foto profil user/grup (API lama, tetep ada).
 * @returns {Promise<{url?: string, directPath?: string, id?: string} | null>}
 */
export async function getProfilePictureUrl(client, jid) {
    try {
        return await withTimeout(queryUrl(client, jid), QUERY_TIMEOUT, 'getProfilePicture')
    } catch {
        return null
    }
}

/**
 * Ambil foto profil sebagai Buffer (cached + IPv4-only + retry).
 * @returns {Promise<Buffer | null>} null = ga ada PP / gagal
 */
export async function getProfilePictureBuffer(client, jid) {
    const key = String(jid ?? '').trim()
    if (!key) return null

    const hit = getCached(key)
    if (hit) return hit.neg ? null : (hit.buf ?? null)

    let info = null
    let definitive = false
    try {
        info = await withTimeout(queryUrl(client, key), QUERY_TIMEOUT, 'getProfilePicture')
        definitive = true // query sukses: null = beneran ga punya PP
    } catch {
        definitive = false // timeout/error jaringan — jangan di-cache negatif
    }

    if (!info?.url) {
        if (definitive) setCached(key, { neg: true })
        return null
    }

    try {
        const buf = await fetchBinary(info.url, { tries: 3, timeout: 15000, referer: 'https://www.whatsapp.com/' })
        setCached(key, { buf, url: info.url, neg: false })
        return buf
    } catch {
        return null // gagal download → ga di-cache, biar bisa dicoba lagi
    }
}
