/**
 * gemini-cloud.js — Gemini via api-cloud.my.id (pengganti gemini-chat lama).
 *
 * Endpoint:
 *   teks    : GET https://api-cloud.my.id/ai/gemini?message=&model=auto&apikey=
 *   vision  : GET https://api-cloud.my.id/ai/gemini-vision?message=&imageUrl=&model=auto&apikey=
 *
 * `imageUrl` wajib URL publik — kalau dikasih Buffer, diupload dulu ke catbox.
 * `instructions` (opsional) = system instruction buat Gemini; dipakai autoai
 * biar prompt system/persona ikut masuk parameter instructions.
 */
import axios from 'axios'
import { uploadCatbox } from '../function/catbox.js'

export const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'
export const API_TEXT = 'https://api-cloud.my.id/ai/gemini'
export const API_VISION = 'https://api-cloud.my.id/ai/gemini-vision'
export const TIMEOUT_MS = 90000

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

function ambilTeks(body) {
    const kandidat = [
        body?.result?.reply, body?.result?.response, body?.result?.text,
        body?.result?.message, body?.result?.answer, body?.result?.content,
        body?.data?.reply, body?.data?.response, body?.data?.text,
        body?.reply, body?.response, body?.text, body?.message,
        typeof body?.result === 'string' ? body.result : null
    ]
    for (const k of kandidat) {
        if (typeof k === 'string' && k.trim()) return k.trim()
    }
    return ''
}

/**
 * @param {string} message
 * @param {{ image?: Buffer|null, imageUrl?: string, instructions?: string,
 *           model?: string, timeout?: number }} [opts]
 * @returns {Promise<{ok:true, teks:string, model:string} | {ok:false, error:string}>}
 */
export async function chat(message, opts = {}) {
    const pesan = String(message ?? '').trim()
    let imageUrl = String(opts.imageUrl ?? '').trim()
    const image = opts.image ?? null

    if (!imageUrl && image?.length) {
        try {
            imageUrl = await uploadCatbox(Buffer.from(image), { filename: 'gambar.jpg', mime: 'image/jpeg' })
        } catch (err) {
            return { ok: false, error: `upload gambar buat Gemini gagal: ${err?.message || err}` }
        }
    }
    if (!pesan && !imageUrl) return { ok: false, error: 'pesan & gambar kosong' }

    const url = imageUrl ? API_VISION : API_TEXT
    const params = {
        message: pesan || 'Jelaskan isi gambar ini secara detail.',
        model: String(opts.model ?? 'auto'),
        apikey: API_KEY
    }
    if (imageUrl) params.imageUrl = imageUrl
    const instructions = String(opts.instructions ?? '').trim()
    if (instructions) params.instructions = instructions.slice(0, 4000)

    let res
    try {
        res = await axios.get(url, {
            params,
            timeout: Number(opts.timeout) || TIMEOUT_MS,
            headers: { 'User-Agent': UA, Accept: 'application/json' },
            validateStatus: () => true
        })
    } catch (err) {
        // lempar biar withRetry bisa retry error jaringan (timeout/reset/dll)
        throw err
    }

    const body = res?.data
    if (res?.status !== 200 || body?.status === false) {
        const pesanErr = body?.error || body?.message || `server balas HTTP ${res?.status ?? '?'}`
        return { ok: false, error: String(pesanErr) }
    }
    const teks = ambilTeks(body)
    if (!teks) return { ok: false, error: 'balasan Gemini kosong' }
    const model = String(body?.result?.model ?? body?.model ?? (imageUrl ? 'gemini-vision' : 'gemini'))
    return { ok: true, teks, model }
}

export default { chat, API_KEY, API_TEXT, API_VISION, TIMEOUT_MS }
