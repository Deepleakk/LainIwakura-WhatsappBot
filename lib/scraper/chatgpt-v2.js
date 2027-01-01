/**
 * Name: chatgpt-v2
 * Creator: Kaze (api-cloud.my.id)
 * Description: ChatGPT v2 via api-cloud.my.id — chat / search / vision / generate / edit
 * Date: 2026-12-16
 * Tools/Library: Nodejs/axios
 *
 * Endpoint: GET https://api-cloud.my.id/ai/chatgptv2
 *   - text   : WAJIB, teks prompt.
 *   - action : chat | search | vision | generate | edit (default chat).
 *   - image  : WAJIB buat action vision & edit — isinya LINK gambar publik
 *              http(s) (server yang nembak gambarnya, jadi link WA terenkripsi
 *              nggak bisa dipake; upload dulu ke host publik).
 *
 * Balasan sukses: { status: true, creator: 'Kaze', result: { text }, quota: {...} }
 * Balasan gagal : { status: false, error: '...' } — pesannya diteruskan apa
 *                 adanya (contoh: "Action search butuh CHATGPT_TOKEN di server").
 *
 * Quota HARIAN server = 2000 request (lihat field `quota` di balasan sukses).
 * Karena itu fungsi ini SEKALI jalan per panggilan, bukan retry-loop:
 * request gagal / ditolak server langsung dikembalikan sebagai ok:false.
 **/

import axios from 'axios'
import { Agent as HttpsAgent } from 'node:https'

export const API_URL = 'https://api-cloud.my.id/ai/chatgptv2'

// action yang server terima (selain ini = salah ketik → ditolak sebelum request)
export const AKSI_VALID = ['chat', 'search', 'vision', 'generate', 'edit']
// action yang WAJIB bawa `image` (link gambar publik)
export const AKSI_BUTUH_GAMBAR = ['vision', 'edit']

// timeout 90s: action vision/edit suka lama (server nunduk gambar dulu)
export const TIMEOUT_MS = 90000

const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const AGENT = new HttpsAgent({ keepAlive: true, family: 4 })

/**
 * Rakit query param sesuai aturan server: `action` selalu dikirim (default
 * `chat`), `image` cuma ikut kalau diisi, `text` di-trim.
 * @param {{text?:string, action?:string, image?:string}} opts
 * @returns {{text:string, action:string, image?:string}}
 */
export function buildParams({ text, action, image } = {}) {
    const params = {
        text: String(text ?? '').trim(),
        action: (String(action ?? '').trim().toLowerCase() || 'chat')
    }
    const img = String(image ?? '').trim()
    if (img) params.image = img
    return params
}

/**
 * Tanya ChatGPT v2.
 * @param {{text?:string, action?:string, image?:string}} opts
 * @returns {Promise<{ok:true, teks:string} | {ok:false, error:string}>}
 *   ok:false juga dipakai buat penolakan server (search/generate tanpa token,
 *   link gambar nggak kebaca, quota habis) — pesannya siap ditampilkan.
 */
export async function tanyaChatGptV2({ text, action = 'chat', image } = {}) {
    const params = buildParams({ text, action, image })

    // validasi lokal: hemat quota, jangan buang request buat input yang jelas salah
    if (!params.text) return { ok: false, error: 'Parameter text wajib diisi' }
    if (!AKSI_VALID.includes(params.action)) {
        return { ok: false, error: `action "${params.action}" nggak dikenal (pilih: ${AKSI_VALID.join(', ')})` }
    }
    if (AKSI_BUTUH_GAMBAR.includes(params.action) && !params.image) {
        return { ok: false, error: `Parameter image (link gambar) wajib diisi untuk action ${params.action}` }
    }

    let res
    try {
        res = await axios.get(API_URL, {
            params,
            timeout: TIMEOUT_MS,
            headers: {
                'User-Agent': UA,
                Accept: 'application/json',
                Referer: 'https://api-cloud.my.id/'
            },
            httpsAgent: AGENT,
            validateStatus: () => true
        })
    } catch (err) {
        const kode = err?.code ? ` (${err.code})` : ''
        return { ok: false, error: `gagal konek ke api-cloud${kode}: ${err?.message ?? err}` }
    }

    const body = res?.data

    // HTTP error: utamakan pesan `error` dari body (server sering balas 4xx + alasan)
    if (res?.status !== 200) {
        const pesan = body?.error || body?.message
        return { ok: false, error: pesan ? String(pesan) : `server balas HTTP ${res?.status ?? '?'}` }
    }

    if (body?.status === false) {
        return { ok: false, error: String(body?.error || 'permintaan ditolak server') }
    }

    const teks = String(body?.result?.text ?? '').trim()
    if (!teks) return { ok: false, error: 'balasan server kosong' }

    return { ok: true, teks }
}
