import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { AKSI_BUTUH_GAMBAR, AKSI_VALID, tanyaChatGptV2 } from '../../lib/scraper/chatgpt-v2.js'
import { tanyaChatGptV3 } from '../../lib/scraper/chatgpt-v3.js'
import { kirimAIRich } from './gemini.js'

const URL_RE = /^https?:\/\/\S+$/i
const DISCLAIMER_CHATGPT = 'This Message Is Created By ChatGPT'

const PROMPT_DEFAULT = {
    vision: 'Jelaskan isi gambar ini secara detail.',
    edit: 'Perbaiki gambar ini biar lebih rapi.'
}

const bukaEnvelope = (m) =>
    m?.documentWithCaptionMessage?.message ??
    m?.viewOnceMessage?.message ??
    m?.viewOnceMessageV2?.message ??
    m?.viewOnceMessageV2Extension?.message ??
    m?.ephemeralMessage?.message ??
    m

export function pickImage(target) {
    const m = bukaEnvelope(target?.message || target?.rawMessage)
    if (!m) return null
    const raw = m.imageMessage || m.stickerMessage || m.documentMessage
    if (!raw) return null
    if (m.stickerMessage) return target
    const mime = raw.mimetype || raw.mimeType || ''
    const ext = String(raw.fileName || '').split('.').pop()?.toLowerCase()
    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) return target
    return null
}

export function parseArgs(args = []) {
    const bersih = (Array.isArray(args) ? args : []).map((a) => String(a ?? '').trim()).filter(Boolean)
    const pertama = bersih[0]?.toLowerCase()
    const action = AKSI_VALID.includes(pertama) ? bersih.shift().toLowerCase() : 'chat'
    let image = ''
    if (AKSI_BUTUH_GAMBAR.includes(action)) {
        const i = bersih.findIndex((a) => URL_RE.test(a))
        if (i !== -1) image = bersih.splice(i, 1)[0]
    }
    return { action, text: bersih.join(' ').trim(), image }
}

async function tanyaDenganFallback({ text, action, image }) {
    const pertama = await tanyaChatGptV2({ text, action, image })
    if (pertama.ok) return pertama
    // API kedua (chatgptv3) cuma teks — dipakai kalau API pertama gagal/down
    if (!AKSI_BUTUH_GAMBAR.includes(action)) {
        const kedua = await tanyaChatGptV3({ text })
        if (kedua.ok) return kedua
        return { ok: false, error: `${pertama.error}\nFallback ChatGPT v3 juga gagal: ${kedua.error}` }
    }
    return pertama
}

async function run(msg, helper) {
    const { action, text, image } = parseArgs(msg.args)
    const butuhGambar = AKSI_BUTUH_GAMBAR.includes(action)

    if (!(msg.args ?? []).length) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    const target = pickImage(msg.quoted) || pickImage(msg)

    if (butuhGambar && !image && !target) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.tanpaGambar.join('\n'))
    }

    if (!text && !butuhGambar) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        let imageUrl = image
        if (butuhGambar && !imageUrl) {
            const buf = await target.download()
            if (!buf?.length) throw new Error('gambar tidak bisa diunduh')
            const { uploadCatbox } = await import('../../lib/function/catbox.js')
            const link = await uploadCatbox(Buffer.from(buf), { filename: 'gambar.jpg', mime: 'image/jpeg' })
            imageUrl = String(link ?? '').trim()
            if (!imageUrl) throw new Error('upload gambar gagal, link kosong')
        }

        const hasil = await tanyaDenganFallback({
            text: text || PROMPT_DEFAULT[action],
            action,
            image: butuhGambar ? imageUrl : ''
        })
        if (!hasil.ok) {
            await msg.react('❌').catch(() => {})
            return msg.reply(hasil.error)
        }

        await kirimAIRich(msg.client, msg.from, hasil.teks, { quoted: msg.key, title: DISCLAIMER_CHATGPT })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('chatgpt', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'chatgpt', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['chatgpt'],
        Alias: ['gpt', 'ai2'],
        Category: ['ai'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕔𝕙𝕒𝕥𝕘𝕡𝕥',
            '',
            '❓ Gunakan <prefix>chatgpt <pertanyaan> Untuk Bertanya Ke AI ChatGPT',
            '🧩 Sub Command: search, generate, vision, edit',
            '🖼️ Vision Dan Edit Butuh Reply Gambar Atau Stiker'
        ],
        tanpaGambar: ['⚠️ Gambar Tidak Ditemukan!', 'Reply Gambar Atau Stiker Lalu Kirim Ulang Perintahnya.'],
        proses: ['⏳ Sedang Memproses Pertanyaan, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
