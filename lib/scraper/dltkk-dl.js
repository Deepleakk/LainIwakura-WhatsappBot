/**
 * Name: dltkk-downloader
 * Creator: Azén
 * Date: 2026-12-13
 * Library: axios
 **/

/**
 * Description:
 * Downloader serbaguna lewat `dltkk.to` — TikTok, Instagram, X/Twitter, Reddit,
 * Facebook, Twitch, dll (klaim 1000+ situs). Ini SUMBER UTAMA command `;;aio`.
 *
 * Endpoint tunggal: `POST https://dltkk.to/api/download`
 *   body JSON: { url, format: 'mp4' | 'mp3', platform, quality, qid }
 *   → balikin FILE langsung (bukan JSON), jadi responseType arraybuffer.
 *
 * CATATAN PENTING (hasil uji 2026-12-13):
 *   • TikTok (video & audio): **JALAN** dari Node.js biasa, tanpa cookie.
 *   • YouTube: server dltkk balas HTTP 500 ("Download failed") — bahkan saat
 *     dipanggil dari browser asli. Jadi YouTube TIDAK lewat sini.
 *
 * Contoh:
 *   const [meta, hasil] = await downloader('https://vt.tiktok.com/XXX', { format: 'mp3' })
 *   hasil.data[0].stream   // Buffer
 */

import axios from 'axios'

const BASE_URL = 'https://dltkk.to'

const HTTP_STATUS = {
    200: 'OK',
    400: 'Bad Request',
    403: 'Forbidden',
    404: 'Not Found',
    429: 'Too Many Requests',
    500: 'Internal Server Error',
    503: 'Service Unavailable'
}

const UA = 'Mozilla/5.0 (Linux; Android 13; Redmi Note 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'

/** Tebak `platform` dari URL (dltkk minta field ini). */
export function tebakPlatform(url) {
    const s = String(url ?? '').toLowerCase()
    if (s.includes('tiktok')) return 'tiktok'
    if (s.includes('instagram') || s.includes('instagr.am')) return 'instagram'
    if (s.includes('youtube') || s.includes('youtu.be')) return 'youtube'
    if (s.includes('twitter') || s.match(/\/\/x\.com/)) return 'twitter'
    if (s.includes('facebook') || s.includes('fb.watch')) return 'facebook'
    if (s.includes('reddit')) return 'reddit'
    if (s.includes('threads')) return 'threads'
    if (s.includes('twitch')) return 'twitch'
    if (s.includes('pinterest')) return 'pinterest'
    if (s.includes('snackvideo')) return 'snackvideo'
    if (s.includes('likee')) return 'likee'
    return 'other'
}

/**
 * @param {string} url URL media
 * @param {{ format?: 'mp4'|'mp3', platform?: string, quality?: string, timeout?: number }} [opts]
 * @returns {Promise<Array>} `[{creator,status,response},{data:[{format,platform,mimetype,bytes,stream}]}]`
 */
export async function downloader(url, { format = 'mp4', platform = null, quality = '480', timeout = 45000 } = {}) {
    const kosong = (status, response) => [
        { creator: 'Azén', status, response },
        { data: [] }
    ]
    if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) {
        return kosong(400, 'Bad Request')
    }

    const fmt = format === 'mp3' ? 'mp3' : 'mp4'
    try {
        const res = await axios.post(
            `${BASE_URL}/api/download`,
            {
                url: url.trim(),
                format: fmt,
                platform: platform || tebakPlatform(url),
                quality: String(quality),
                qid: `aio${Date.now().toString(36)}`
            },
            {
                headers: {
                    'User-Agent': UA,
                    'Content-Type': 'application/json',
                    Origin: BASE_URL,
                    Referer: `${BASE_URL}/`
                },
                responseType: 'arraybuffer',
                timeout,
                validateStatus: () => true
            }
        )

        const tipe = String(res.headers?.['content-type'] ?? '')
        if (res.status !== 200 || tipe.includes('json')) {
            let pesan = HTTP_STATUS[res.status] ?? `HTTP ${res.status}`
            let status = res.status
            try {
                const j = JSON.parse(Buffer.from(res.data).toString('utf8'))
                if (j?.error) {
                    pesan = String(j.error).slice(0, 200)
                    // HTTP 200 tapi body-nya error → JANGAN lapor "OK"
                    if (status === 200) status = 502
                } else if (status === 200) {
                    pesan = 'respons bukan file media'
                    status = 502
                }
            } catch { /* bukan json */ }
            return kosong(status, pesan)
        }

        const stream = Buffer.from(res.data ?? [])
        if (!stream.length) return kosong(500, 'file kosong')

        return [
            { creator: 'Azén', status: 200, response: 'Its Perfect!' },
            {
                data: [
                    {
                        format: fmt,
                        platform: platform || tebakPlatform(url),
                        mimetype: tipe || (fmt === 'mp3' ? 'audio/mpeg' : 'video/mp4'),
                        bytes: stream.length,
                        stream
                    }
                ]
            }
        ]
    } catch (err) {
        const status = Number(err?.response?.status)
        const pesan = String(err?.code || err?.message || 'gagal')
        // Error jaringan/abort: `err.response.status` bisa 200 walau body-nya
        // diputus server → JANGAN lapor "OK". Kasih status + alasan sebenarnya.
        const jaringan = /ERR_BAD_RESPONSE|ERR_NETWORK|ECONNRESET|ETIMEDOUT|ECONNABORTED|aborted|socket hang up|timeout/i.test(pesan)
        if (!status || jaringan) {
            return kosong(502, `koneksi ke sumber gagal (${pesan.slice(0, 120)})`)
        }
        return kosong(status, HTTP_STATUS[status] ?? pesan.slice(0, 120))
    }
}

export default downloader
