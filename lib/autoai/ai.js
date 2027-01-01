/**
 * ai.js — OTAK autoai.
 *
 * Base model: **DeepSeek** (`lib/scraper/deepseek-chat.js`, chat.deepseek.com)
 * — dipakai karena respons jauh lebih cepat dari Gemini (permintaan owner).
 * Kalau DeepSeek gagal (token expired / error), OTOMATIS fallback ke Gemini
 * (`lib/scraper/gemini-chat.js`) biar bot ga diam.
 *
 * Endpoint DeepSeek punya `sessionId` (multi-turn native), TAPI prompt builder
 * di `prompt.js`/`history.js` udah bawa konteks penuh — jadi tiap panggilan
 * tetap single-turn (stateless) biar perilakunya sama kayak dulu.
 *
 * VISION: `opts.image` (Buffer) → diupload ke DeepSeek (ref_file_ids) dan
 * dibaca model. Gemini cuma dipakai kalau DeepSeek lagi ga bisa.
 *
 * VISION: didukung lewat `opts.image` (Buffer) — gambar dari pesan yg di-quote
 * atau dari pesan user sendiri. Helper `pilihGambar()` + `unduhGambar()` di
 * bawah niru cara `.gemini` milih gambar.
 *
 * Hasil selalu object (ga throw):
 *   { ok, teks, model, conversationId, ms }
 *   gagal → { ok:false, error, code, ms }
 */

import { chat as geminiChat } from '../scraper/gemini-cloud.js'
import { withRetry } from '../function/retry.js'

/** backend DeepSeek — di-import dinamis biar boot ga berat */
const deepseekChat = async (prompt, opts) => {
    const { chat } = await import('../scraper/deepseek-chat.js')
    return chat(prompt, { model: 'deepseek-chat', ...opts })
}

/** model yang lagi dipakai ('deepseek' | 'gemini') — dipilih lewat env */
export const BACKEND = (process.env.AUTOAI_BACKEND || 'deepseek').toLowerCase()

export const MAKS_GAMBAR = 6 * 1024 * 1024   // 6 MB — batas gambar buat vision
export const PROMPT_GAMBAR = 'Jelaskan isi gambar ini secara detail.'
export const MAKS_GAMBAR_SEKALI = 4

const bukaEnvelope = (m) =>
    m?.documentWithCaptionMessage?.message ??
    m?.viewOnceMessage?.message ??
    m?.viewOnceMessageV2?.message ??
    m?.viewOnceMessageV2Extension?.message ??
    m?.ephemeralMessage?.message ??
    m

/** pesan yg ada gambarnya (image / stiker / dokumen foto) → balikin target-nya */
export function pilihGambar(target) {
    const m = bukaEnvelope(target?.message || target?.rawMessage || target || {})
    if (!m) return null
    const raw = m.imageMessage
        || m.stickerMessage
        || m.documentMessage
    if (!raw) return null
    if (m.stickerMessage) return target
    const mime = raw.mimetype || raw.mimeType || ''
    const ext = String(raw.fileName || '').split('.').pop()?.toLowerCase()
    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) return target
    return null
}

/**
 * Download gambar dari pesan (target hasil pilihGambar).
 * @returns {{ ok: boolean, buffer?: Buffer, bytes?: number, error?: string, code?: string }}
 */
export async function unduhGambar(target, maks = MAKS_GAMBAR) {
    if (!target || typeof target.download !== 'function') {
        return { ok: false, code: 'ENOTARGET', error: 'target ga bisa di-download (bukan pesan media)' }
    }
    let buf
    try {
        buf = await target.download()
    } catch (e) {
        return { ok: false, code: 'EDOWNLOAD', error: `download gambar gagal: ${e.message}` }
    }
    if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf ?? [])
    if (!buf.length) return { ok: false, code: 'EKOSONG', error: 'gambar kosong (download gagal?)' }
    if (buf.length > maks) {
        return { ok: false, code: 'EBESAR', error: `gambar terlalu besar (${Math.round(buf.length / 1024)} KB, maks ${Math.round(maks / 1024)} KB)` }
    }
    return { ok: true, buffer: buf, bytes: buf.length }
}

/**
 * Tanya AI (Gemini base).
 * @param {{ teks?: string, gambar?: Buffer|null, images?: Buffer[],
 *           retries?: number, delayMs?: number }} o
 * @param {{ chatFn?: Function }} [inj] — injectable buat test
 * @returns {Promise<{ ok: boolean, teks?: string, model?: string, ms: number,
 *                     error?: string, code?: string }>}
 */
export async function tanyaAI(o = {}, inj = {}) {
    // `o.instructions` = system instruction (diteruskan ke Gemini api-cloud)
    const mulai = Date.now()
    let prompt = String(o.teks ?? '').trim()
    const gambar = o.gambar ?? null
    const images = (Array.isArray(o.images) ? o.images : []).filter(Boolean).slice(0, MAKS_GAMBAR_SEKALI)
    if (!prompt && !gambar && !images.length) {
        return { ok: false, code: 'EKOSONG', error: 'prompt & gambar kosong', ms: 0 }
    }
    if (!prompt) prompt = PROMPT_GAMBAR

    const optsChat = {}
    if (gambar) optsChat.image = gambar
    if (images.length) optsChat.images = images

    const retryOpt = {
        delayMs: o.delayMs ?? 1500,
        ...(o.retries != null ? { maxRetries: o.retries } : {})
    }

    // 1) backend utama (default DeepSeek — lebih cepat)
    if (inj.chatFn || BACKEND === 'deepseek') {
        const fnUtama = inj.chatFn ?? deepseekChat
        try {
            const [res, body] = await withRetry(() => fnUtama(prompt, optsChat), {
                ...retryOpt, label: inj.chatFn ? 'autoai ai' : 'autoai deepseek'
            })
            // `inj.chatFn` (test) boleh balikin bentuk DeepSeek ATAU Gemini
            const d = body?.data
            const jawab = d?.content ?? d?.reply
            if (res?.status === 200 && jawab) {
                return {
                    ok: true,
                    teks: String(jawab).trim(),
                    model: String(body?.data?.model ?? (inj.chatFn ? '' : 'deepseek')),
                    conversationId: d?.conversation_id ?? d?.sessionId ?? null,
                    ms: Date.now() - mulai
                }
            }
            // token expired / ditolak → coba fallback (kalau backend utama DeepSeek)
            if (inj.chatFn) {
                return {
                    ok: false, code: 'EGAGAL', ms: Date.now() - mulai,
                    error: `AI: ${res?.response ?? 'gagal'} (status ${res?.status ?? '?'})`
                }
            }
        } catch (e) {
            if (inj.chatFn) {
                return { ok: false, code: 'EEXCEPTION', error: String(e?.message ?? e).slice(0, 300), ms: Date.now() - mulai }
            }
            // jatuh ke fallback Gemini di bawah
        }
    }

    // 2) fallback Gemini (api-cloud, dukung vision + instructions)
    try {
        const gambarGemini = gambar || images[0] || null
        const hasil = await withRetry(() => geminiChat(prompt, {
            ...(gambarGemini ? { image: gambarGemini } : {}),
            ...(o.instructions ? { instructions: o.instructions } : {})
        }), {
            ...retryOpt, label: 'autoai gemini (fallback)'
        })
        if (!hasil?.ok) {
            return {
                ok: false, code: 'EGAGAL', ms: Date.now() - mulai,
                error: `Gemini: ${hasil?.error ?? 'gagal'}`
            }
        }
        return {
            ok: true,
            teks: String(hasil.teks).trim(),
            model: String(hasil.model ?? 'gemini'),
            conversationId: null,
            ms: Date.now() - mulai
        }
    } catch (e) {
        return { ok: false, code: 'EEXCEPTION', error: String(e?.message ?? e).slice(0, 300), ms: Date.now() - mulai }
    }
}

export default { tanyaAI, pilihGambar, unduhGambar, MAKS_GAMBAR, PROMPT_GAMBAR, BACKEND }
