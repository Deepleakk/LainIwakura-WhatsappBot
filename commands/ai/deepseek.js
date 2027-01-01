import { kirimAIRich, pickImage } from './gemini.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

export const DISCLAIMER_DEEPSEEK = 'This Message Is Created By DeepSeek'

export function parseArgs(args = []) {
    const sisa = []
    let model = 'deepseek-chat'
    let thinking = false
    let search = false
    for (const raw of args) {
        const a = String(raw ?? '').toLowerCase()
        if (['r', 'reasoner', 'think', 'thinking', 'nalar'].includes(a)) {
            model = 'deepseek-reasoner'
            thinking = true
        } else if (['web', 'search', 'cari', 'internet'].includes(a)) {
            search = true
        } else if (['chat', 'fast', 'cepat', 'biasa'].includes(a)) {
            model = 'deepseek-chat'
            thinking = false
        } else {
            sisa.push(raw)
        }
    }
    return { prompt: sisa.join(' ').trim(), model, thinking, search }
}

function labelMode(flag) {
    return [
        flag.model === 'deepseek-reasoner' ? 'R1 Thinking' : 'V3',
        flag.search ? 'Web' : ''
    ].filter(Boolean).join(' · ')
}

async function run(msg, helper) {
    const flag = parseArgs(msg.args ?? [])
    let prompt = flag.prompt
    if (!prompt && msg.quoted) prompt = String(msg.quoted.text || msg.quoted.caption || '').trim()

    const target = pickImage(msg.quoted) || pickImage(msg)

    if (!prompt && !target) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const { chat } = await import('../../lib/scraper/deepseek-chat.js')

        let image = null
        if (target) {
            image = await withRetry(() => target.download(), { delayMs: 1500, label: 'deepseek download gambar' })
            if (!image?.length) image = null
        }
        if (!prompt) prompt = 'Jelaskan isi gambar ini secara detail.'

        const opts = { model: flag.model, thinking: flag.thinking, search: flag.search }
        if (image) opts.image = image

        const [res, body] = await withRetry(() => chat(prompt, opts), { delayMs: 1500, label: 'deepseek chat' })
        const jawaban = body?.data?.content
        if (res?.status !== 200 || !jawaban) {
            if (res?.status === 401) throw new Error('Token DeepSeek Kedaluwarsa, Login Ulang Di Browser Lalu Ganti Token Dan Cookies Di File Konfigurasi')
            throw new Error(`DeepSeek: ${res?.response ?? 'gagal'} status ${res?.status ?? '?'}`)
        }

        const mode = labelMode(flag)
        try {
            await kirimAIRich(msg.client, msg.from, jawaban, { quoted: msg.key, title: `${DISCLAIMER_DEEPSEEK}${mode ? ` (${mode})` : ''}` })
        } catch (err) {
            if (debugAktif()) logError('deepseek-airich', err)
            await msg.reply(jawaban).catch(() => {})
        }
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('deepseek', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'deepseek', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'deepseek run' })
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['deepseek'],
        Alias: ['ds', 'deepseekchat', 'askds', 'dschat'],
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
            '⌘ 𝕕𝕖𝕖𝕡𝕤𝕖𝕖𝕜',
            '',
            '❓ Gunakan ;;deepseek <pertanyaan> Untuk Bertanya Ke AI DeepSeek',
            '🧠 Tambahkan r Untuk Model Reasoner, web Untuk Pencarian Web',
            '🖼️ Reply Gambar Agar AI Membaca Gambarnya'
        ],
        proses: ['⏳ Sedang Memproses Pertanyaan, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}