/**
 * Name: y2mate-dl
 * Creator: Azén
 * Date: 2026-12-13
 * Library: axios
 **/

/**
 * Description:
 * Downloader YouTube (mp3/mp4) pengganti `yt-dlp` — backend web y2mate.gs
 * (`eta.etacloud.org`). Dipakai `lib/function/ytsource.js`.
 *
 * Alur (4 langkah, semua HTTP biasa — NGGAK butuh cookie, NGGAK ada Cloudflare):
 *   1. GET  /api/v1/auth?api_key=<key>            → { key }
 *   2. GET  /api/v1/init  (Bearer key)            → { convertURL }
 *   3. GET  <convertURL>&v=<videoId>&f=<mp3|mp4>  → { downloadURL, progressURL, title }
 *      (kalau `redirect: 1`, ikutin `redirectURL` dulu)
 *   4. poll progressURL sampai `progress === 3`, lalu GET downloadURL → Buffer
 *
 * Catatan:
 *   • `title` dari server dipakai sebagai NAMA AUDIO (permintaan owner:
 *     "biar bisa download thumb audio ama nama audio nya").
 *   • Thumbnail TIDAK dari sini (server nggak ngasih) — pakai
 *     `https://i.ytimg.com/vi/<videoId>/hqdefault.jpg`, lihat ytsource.js.
 *   • Cuma 1 varian per format (nggak ada pilih resolusi) — beda dari yt-dlp.
 *
 * Contoh:
 *   const [meta, hasil] = await y2mateDl('jNQXAC9IVRw', 'mp3')
 *   hasil.data[0].title        // 'Me at the zoo'
 *   hasil.data[0].stream       // Buffer audio
 */

import axios from 'axios'

const API_KEY = 'y2mate_ce7df530de87f04a8ea65601c1c33547'
const ASAL = 'https://y2mate.gs/'
const HOST_AUTH = 'https://eta.etacloud.org'
const UA = 'Mozilla/5.0 (Linux; Android 13; Redmi Note 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'

const HEADER = {
    'User-Agent': UA,
    Referer: ASAL,
    Origin: ASAL
}

/** Ambil videoId dari URL YouTube apa pun (`watch?v=`, `youtu.be/`, `shorts/`). */
export function ambilVideoId(url) {
    const teks = String(url ?? '').trim()
    if (/^[\w-]{11}$/.test(teks)) return teks
    const pola = [
        /[?&]v=([\w-]{11})/,
        /youtu\.be\/([\w-]{11})/,
        /youtube\.com\/shorts\/([\w-]{11})/,
        /youtube\.com\/embed\/([\w-]{11})/,
        /youtube\.com\/live\/([\w-]{11})/
    ]
    for (const p of pola) {
        const m = p.exec(teks)
        if (m) return m[1]
    }
    return null
}

/** Langkah 1+2: ambil `convertURL` yang sudah bertanda tangan. */
export async function ambilConvertUrl({ timeout = 15000 } = {}) {
    const authRes = await axios.get(`${HOST_AUTH}/api/v1/auth`, {
        params: {
            api_key: API_KEY,
            _: Date.now()
        },
        headers: HEADER,
        timeout
    })
    const key = authRes.data?.key
    if (!key) throw new Error(`auth y2mate gagal: ${JSON.stringify(authRes.data)?.slice(0, 200)}`)

    const initRes = await axios.get(`${HOST_AUTH}/api/v1/init`, {
        params: {
            _: Date.now()
        },
        headers: {
            ...HEADER,
            Authorization: `Bearer ${key}`
        },
        timeout
    })
    const convertURL = initRes.data?.convertURL
    if (!convertURL) throw new Error(`init y2mate gagal: ${JSON.stringify(initRes.data)?.slice(0, 200)}`)
    return convertURL
}

/**
 * Konversi + unduh.
 * @param {string} urlOrId URL YouTube atau videoId 11 karakter
 * @param {'mp3'|'mp4'} format
 * @returns {Promise<Array>} `[{ creator, status, response }, { data: [{ title, videoId, format, stream, mimetype, bytes }] }]`
 */
export async function y2mateDl(urlOrId, format = 'mp3', { timeout = 20000, pollMax = 20 } = {}) {
    const videoId = ambilVideoId(urlOrId)
    if (!videoId) throw new Error(`videoId YouTube nggak kebaca dari: ${urlOrId}`)
    const f = format === 'mp4' ? 'mp4' : 'mp3'

    const convertURL = await ambilConvertUrl({ timeout })

    let conv = await axios.get(convertURL, {
        params: {
            v: videoId,
            f,
            _: Date.now()
        },
        headers: HEADER,
        timeout
    })
    if (conv.data?.redirect === 1 && conv.data?.redirectURL) {
        conv = await axios.get(conv.data.redirectURL, {
            headers: HEADER,
            timeout
        })
    }

    const { progressURL, downloadURL } = conv.data || {}
    if (!downloadURL) throw new Error(`convert y2mate gagal: ${JSON.stringify(conv.data)?.slice(0, 200)}`)

    // judul = NAMA AUDIO. Kadang baru muncul di progress, jadi dicek dua-duanya.
    let title = String(conv.data?.title ?? '').trim()
    if (progressURL) {
        for (let i = 0; i < pollMax; i++) {
            const p = await axios.get(progressURL, {
                headers: HEADER,
                timeout
            })
            if (p.data?.title) title = String(p.data.title).trim()
            const err = Number(p.data?.error ?? 0)
            if (err !== 0) throw new Error(`progress y2mate error ${err}`)
            if (Number(p.data?.progress) === 3) break
            await new Promise((r) => setTimeout(r, 1200))
        }
    }

    const unduh = await axios.get(downloadURL, {
        responseType: 'arraybuffer',
        headers: HEADER,
        timeout: Math.max(timeout, 60000)
    })
    const stream = Buffer.from(unduh.data ?? [])
    if (!stream.length) throw new Error('file hasil unduhan kosong')

    return [
        {
            creator: 'Azén',
            status: 200,
            response: 'Its Perfect!'
        },
        {
            data: [
                {
                    title,
                    videoId,
                    format: f,
                    mimetype: unduh.headers?.['content-type'] || (f === 'mp3' ? 'audio/mpeg' : 'video/mp4'),
                    bytes: stream.length,
                    stream
                }
            ]
        }
    ]
}

export default y2mateDl
