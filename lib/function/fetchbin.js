/**
 * fetchbin.js — download media jadi Buffer (SATU helper, jangan bikin copy lagi).
 *
 * PENTING: WAJIB kirim User-Agent. Beberapa CDN (contoh tikcdn.io punya ssstik)
 * balikin `204 No Content` + body KOSONG kalo request gak pake UA — gejalanya
 * "buffer mp3/mp4 kosong" walau URL-nya valid. Kalo masih kosong → retry.
 */

import axios from 'axios'

export const BROWSER_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

/**
 * @param {string} url
 * @param {{ referer?: string|null, tries?: number, timeout?: number }} [opts]
 * @returns {Promise<Buffer>}
 */
export async function fetchBin(url, { referer = null, tries = 2, timeout = 120000 } = {}) {
    let last = 'gak ada percobaan'
    for (let i = 0; i < Math.max(1, tries); i++) {
        try {
            const res = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout,
                maxRedirects: 5,
                validateStatus: () => true,
                headers: {
                    'User-Agent': BROWSER_UA,
                    Accept: '*/*',
                    'Accept-Language': 'en-US,en;q=0.9',
                    ...(referer ? { Referer: referer } : {})
                }
            })
            const buf = Buffer.from(res.data ?? [])
            if (res.status === 200 && buf.length) return buf
            last = `HTTP ${res.status} (${buf.length} byte)`
        } catch (err) {
            last = err?.message || String(err)
        }
        if (i + 1 < tries) await new Promise((r) => setTimeout(r, 1000))
    }
    throw new Error(`download media gagal — ${last}`)
}
