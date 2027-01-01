/**
 * chatgpt-v3.js — ChatGPT fallback via api-cloud.my.id.
 *
 * Endpoint: GET https://api-cloud.my.id/ai/chatgptv3?text=&apikey=
 * Response: { status:true, result:{ model, question, response }, quota }
 *
 * Dipakai sebagai API kedua kalau chatgptv2 gagal/down (khusus teks).
 */
import axios from 'axios'

export const API_URL = 'https://api-cloud.my.id/ai/chatgptv3'
export const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'
export const TIMEOUT_MS = 60000

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export async function tanyaChatGptV3({ text } = {}) {
    const pesan = String(text ?? '').trim()
    if (!pesan) return { ok: false, error: 'Parameter text wajib diisi' }
    let res
    try {
        res = await axios.get(API_URL, {
            params: { text: pesan, apikey: API_KEY },
            timeout: TIMEOUT_MS,
            headers: { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://api-cloud.my.id/' },
            validateStatus: () => true
        })
    } catch (err) {
        const kode = err?.code ? ` (${err.code})` : ''
        return { ok: false, error: `gagal konek ke chatgptv3${kode}: ${err?.message ?? err}` }
    }
    const body = res?.data
    if (res?.status !== 200 || body?.status === false) {
        return { ok: false, error: String(body?.error || body?.message || `server balas HTTP ${res?.status ?? '?'}`) }
    }
    const teks = String(body?.result?.response ?? body?.result?.text ?? body?.result?.reply ?? '').trim()
    if (!teks) return { ok: false, error: 'balasan server kosong' }
    return { ok: true, teks, model: String(body?.result?.model ?? 'gpt-4o-mini') }
}

export default { tanyaChatGptV3, API_URL, API_KEY, TIMEOUT_MS }
