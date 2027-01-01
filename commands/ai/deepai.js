import { kirimAIRich, pickImage } from './gemini.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

export const DISCLAIMER_DEEPAI = 'This Message Is Created By DeepAI'

function ambilPrompt(msg) {
    let prompt = (msg.args?.join(' ') ?? '').trim()
    if (!prompt && msg.quoted) prompt = String(msg.quoted.text || msg.quoted.caption || '').trim()
    return prompt
}

async function run(msg, helper) {
    const prompt = ambilPrompt(msg)
    const target = pickImage(msg.quoted) || pickImage(msg)

    if (!prompt) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    try {
        const { chat } = await import('../../lib/scraper/deepai-chat.js')
        let image = null
        if (target) {
            image = await withRetry(() => target.download(), { delayMs: 1500, label: 'deepai download gambar' })
            if (!image?.length) image = null
        }

        const [res, body] = await withRetry(() => chat(prompt, image), { delayMs: 1500, label: 'deepai chat' })
        const balasan = body?.data?.reply
        if (res?.status !== 200 || !balasan) {
            throw new Error(`DeepAI: ${res?.response ?? 'gagal'} status ${res?.status ?? '?'}`)
        }

        await kirimAIRich(msg.client, msg.from, String(balasan), { quoted: msg.key, title: DISCLAIMER_DEEPAI })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('deepai', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'deepai', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'deepai run' })
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['deepai'],
        Alias: ['aichat', 'deepaichat', 'dai'],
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
            '⌘ 𝕕𝕖𝕖𝕡𝕒𝕚',
            '',
            '❓ Gunakan ;;deepai <pertanyaan> Untuk Bertanya Ke AI DeepAI',
            '🖼️ Reply Gambar Agar AI Membaca Gambarnya'
        ],
        proses: ['⏳ Sedang Memproses Pertanyaan, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}