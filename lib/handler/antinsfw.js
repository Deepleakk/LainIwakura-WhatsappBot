/**
 * antinsfw.js — scan foto yang dikirim di grup lewat api-cloud nsfwscan.
 *
 * Config: group.json → `antinsfw: { on, warn }`
 * Command: `;;antinsfw on|off|-warn:N` (commands/group/antinsfw.js)
 *
 * Aturan:
 *   • cuma foto (imageMessage / dokumen gambar); command & pesan bot di-skip
 *   • rate limit API 10 detik / request → kalau masih dalam jeda, foto
 *     berikutnya DI-SKIP (ga antre, ga nge-blok chat)
 *   • terdeteksi NSFW → pesan dihapus + warn (owner/admin ikut Admingetwarned)
 */
import axios from 'axios'
import { getGroup, isGroupAdmin } from './groupfetch.js'
import { adminProtected } from './warnstore.js'
import { cleanId } from './lid-cache.js'
import { logError, debugAktif } from './log.js'
import { hapusPesanBiasa } from '../function/hapus-pesan.js'
import { terapkanWarnAnti, penaltyAnti } from './anti-warn.js'
import { uploadCatbox } from '../function/catbox.js'
import { downloadMediaBuffer } from './mediafetch.js'

const API = 'https://api-cloud.my.id/tools/nsfwscan'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'
export const JEDA_SCAN_MS = 10000

let terakhirScan = 0

/** reset timestamp rate-limit (buat test) */
export function resetRateLimitNsfw() { terakhirScan = 0 }

const bukaEnvelope = (m) =>
    m?.documentWithCaptionMessage?.message ??
    m?.viewOnceMessage?.message ??
    m?.viewOnceMessageV2?.message ??
    m?.viewOnceMessageV2Extension?.message ??
    m?.ephemeralMessage?.message ??
    m

/** pesan ini bawa foto yang bisa discan? */
export function adaFoto(msg) {
    const raw = bukaEnvelope(msg?.message || msg?.rawMessage)
    if (!raw) return false
    if (raw.imageMessage) return true
    const doc = raw.documentMessage
    if (doc && String(doc.mimetype || '').startsWith('image/')) return true
    return false
}

/** cari sinyal NSFW dari respons API (bentuk field bisa macem-macem) */
export function deteksiNsfw(body) {
    if (body == null) return { kena: false }
    if (typeof body === 'boolean') return { kena: body }
    const r = body?.result ?? body?.data ?? body
    if (typeof r === 'boolean') return { kena: r }
    if (typeof r === 'string') {
        const s = r.toLowerCase()
        if (/\b(safe|sfw|normal|aman|clean)\b/.test(s)) return { kena: false }
        if (/\b(nsfw|porn|hentai|sexual|explicit|nude|unsafe|adult)\b/.test(s)) return { kena: true, label: s }
        return { kena: false }
    }
    if (r && typeof r === 'object') {
        for (const k of ['nsfw', 'isNsfw', 'is_nsfw', 'unsafe', 'isUnsafe', 'porn', 'adult', 'explicit', 'sexual', 'hentai']) {
            if (typeof r[k] === 'boolean' && r[k]) return { kena: true, label: k }
        }
        const teksLabel = []
        for (const k of ['label', 'status', 'verdict', 'classification', 'class', 'category', 'result', 'message', 'prediction']) {
            if (typeof r[k] === 'string') teksLabel.push(r[k])
        }
        if (Array.isArray(r.tags)) teksLabel.push(...r.tags.map(String))
        const gabung = teksLabel.join(' ').toLowerCase()
        if (/\b(safe|sfw|normal|aman|clean)\b/.test(gabung)) return { kena: false }
        if (/\b(nsfw|porn|hentai|sexual|explicit|nude|unsafe|adult)\b/.test(gabung)) return { kena: true, label: gabung.trim() }
        for (const k of ['score', 'nsfwScore', 'nsfw_score', 'pornScore', 'porn_score']) {
            const n = Number(r[k])
            if (Number.isFinite(n)) {
                const rasio = n > 1 ? n / 100 : n
                if (rasio >= 0.5) return { kena: true, label: `${k}=${n}` }
                return { kena: false }
            }
        }
    }
    try {
        const mentah = JSON.stringify(body).toLowerCase()
        if (/"(nsfw|isnsfw|is_nsfw|unsafe|porn|hentai)"\s*:\s*true/.test(mentah)) return { kena: true }
    } catch { /* ignore */ }
    return { kena: false }
}

/**
 * Tangani pesan grup: kalau antinsfw on & ada foto → scan → kalau NSFW hapus + warn.
 * @returns {Promise<boolean>} true = pesan ditangani (dihapus)
 */
export async function handleAntiNsfw(msg) {
    if (!msg?.isGroup || msg.isCmd || msg.fromMe) return false
    const g = getGroup(msg.from)
    const setelan = g?.antinsfw
    if (!setelan?.on) return false
    if (!adaFoto(msg)) return false
    if (msg.isOwner) return false

    const now = Date.now()
    if (now - terakhirScan < JEDA_SCAN_MS) return false

    let isAdm = false
    try { isAdm = await isGroupAdmin(msg.client, msg.from, msg.senderLid, msg.senderBare) } catch { /* bukan admin */ }
    if (adminProtected(g, isAdm)) return false

    terakhirScan = now
    try {
        const buf = await downloadMediaBuffer(msg.client, msg.message, msg.event)
        if (!buf?.length) return false
        const link = await uploadCatbox(Buffer.from(buf), { filename: 'foto.jpg', mime: 'image/jpeg' })
        const res = await axios.get(API, {
            params: { url: link, apikey: API_KEY },
            timeout: 60000,
            validateStatus: () => true
        })
        const body = res.data
        if (res.status !== 200 || body?.status === false) {
            if (debugAktif()) logError('antinsfw', new Error(String(body?.error || body?.message || `HTTP ${res.status}`)))
            return false
        }
        const cek = deteksiNsfw(body)
        if (!cek.kena) return false

        const { botAdminDi, kabarBotBukanAdmin } = await import('./botadmin.js')
        if (await botAdminDi(msg.client, msg.from) === false) {
            await kabarBotBukanAdmin(msg, { judul: 'Anti NSFW', kata: 'foto NSFW' })
            return true
        }
        const lid = cleanId(msg.senderLid || msg.senderBare || '')
        const dihapus = await hapusPesanBiasa(msg)
        const w = await terapkanWarnAnti(msg, { lid, penalty: penaltyAnti(setelan.warn, 1), alasan: 'antinsfw' })
        await msg.client.message.send(msg.from, {
            conversation:
                '🔞 *NSFW Detected*\n' +
                `Pesan dari ${lid ? `@${lid}` : 'kamu'} sudah dihapus karena terdeteksi NSFW` +
                (dihapus ? '' : '\n_(hapus gagal, cek admin bot)_') +
                (w.dilewati ? '' : `\n${w.teks}`)
        })
        return true
    } catch (err) {
        if (debugAktif()) logError('antinsfw', err)
        return false
    }
}

export default { handleAntiNsfw, deteksiNsfw, adaFoto, resetRateLimitNsfw, JEDA_SCAN_MS }
