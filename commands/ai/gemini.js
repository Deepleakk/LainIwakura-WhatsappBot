import { RichForward } from '../../lib/function/richforward.js'
import { chat } from '../../lib/scraper/gemini-cloud.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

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

const FENCE = /^\s*```\s*([\w+#.\-]*)\s*$/
const TROW = /^\s*\|.*\|\s*$/
const TSEP = /^\s*\|?[\s:|-]+\|?\s*$/

const tCells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())

export function addMarkdownSections(rich, markdown) {
    const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
    let buf = []
    let ditambah = 0

    const flush = () => {
        const chunk = buf.join('\n').trim()
        buf = []
        if (chunk) {
            rich.addText(chunk)
            ditambah++
        }
    }

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]

        const fence = FENCE.exec(line)
        if (fence) {
            flush()
            const lang = fence[1] || 'text'
            const code = []
            i++
            while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++])
            rich.addCode(lang, code.join('\n'))
            ditambah++
            continue
        }

        if (TROW.test(line) && i + 1 < lines.length && TSEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
            flush()
            const rows = [tCells(line)]
            i += 2
            while (i < lines.length && TROW.test(lines[i]) && !TSEP.test(lines[i])) rows.push(tCells(lines[i++]))
            i--
            rich.addTable(rows, { diSections: true })
            ditambah++
            continue
        }

        buf.push(line)
    }
    flush()

    if (!ditambah) rich.addText(String(markdown ?? '').trim() || '-')
    return rich
}

export const DISCLAIMER_GEMINI = 'This Message Is Created By Gemini'

export async function kirimAIRich(client, from, text, { quoted, title } = {}) {
    const rich = addMarkdownSections(new RichForward(client), text)
    if (title) rich.setTitle(title)
    return rich.send(from, quoted ? { quote: quoted } : {})
}

async function run(msg, helper) {
    let prompt = (msg.args?.join(' ') ?? '').trim()
    if (!prompt && msg.quoted) prompt = String(msg.quoted.text || msg.quoted.caption || '').trim()

    const target = pickImage(msg.quoted) || pickImage(msg)

    if (!prompt && !target) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        let image = null
        if (target) {
            image = await withRetry(() => target.download(), { delayMs: 1500, label: 'gemini download gambar' })
            if (!image?.length) image = null
        }
        if (!prompt) prompt = 'Jelaskan isi gambar ini secara detail.'

        const hasil = await withRetry(
            () => chat(prompt, image ? { image } : {}),
            { delayMs: 1500, label: 'gemini chat' }
        )
        if (!hasil?.ok) {
            throw new Error(`Gemini: ${hasil?.error ?? 'gagal'}`)
        }

        await kirimAIRich(msg.client, msg.from, hasil.teks, { quoted: msg.key, title: DISCLAIMER_GEMINI })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('gemini', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'gemini', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'gemini run' })
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['gemini'],
        Alias: ['gem', 'geminichat', 'askgemini'],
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
            '⌘ 𝕘𝕖𝕞𝕚𝕟𝕚',
            '',
            '❓ Gunakan <prefix>gemini <pertanyaan> Untuk Bertanya Ke AI Gemini',
            '🖼️ Reply Gambar, Stiker, Atau Pesan Agar AI Membacanya'
        ],
        proses: ['⏳ Sedang Memproses Pertanyaan, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}