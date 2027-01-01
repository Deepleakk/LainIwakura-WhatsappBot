import { getProvider, textToImage } from '../../lib/scraper/imagegen.js'
import { fieldMedia, uploadMedia } from '../../lib/function/proto-media.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

const MAKS_PROMPT = 600

const labelProvider = (provider) => (provider === 'ezmaker' ? 'ezmaker.ai' : 'Pollinations')

export function rapikanPrompt(args = []) {
    const bersih = (Array.isArray(args) ? args : [])
        .map((a) => String(a ?? '').trim())
        .filter(Boolean)
        .join(' ')
    return bersih.slice(0, MAKS_PROMPT)
}

export function susunCaption(prompt, { width, height, provider } = {}) {
    const ukuran = width && height ? ` · ${width}×${height}` : ''
    return `🎨 *Text2Img* · ${labelProvider(provider)}${ukuran}\n${String(prompt ?? '').slice(0, 200)}`
}

export async function kirimGambar(msg, buffer, { mimetype = 'image/jpeg', caption = '' } = {}) {
    if (!buffer?.length) throw new Error('buffer gambar kosong')
    const up = await uploadMedia(msg.client, buffer, { type: 'image', mimetype })
    const isi = fieldMedia(up, { mimetype, caption })
    await msg.client.message.send(msg.from, { imageMessage: isi }, msg.opsiReply())
    return isi
}

async function run(msg, helper) {
    const prompt = rapikanPrompt(msg.args ?? [])
    if (!prompt) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const [res, body] = await withRetry(() => textToImage(prompt), {
            delayMs: 1500,
            label: 'text2img'
        })
        const hasil = body?.data
        if (res?.status !== 200 || !hasil?.buffer?.length) {
            throw new Error(`${labelProvider(hasil?.provider ?? getProvider())}: ${res?.response ?? 'gagal'} status ${res?.status ?? '?'}`)
        }

        await kirimGambar(msg, hasil.buffer, {
            mimetype: hasil.mimetype || 'image/jpeg',
            caption: susunCaption(prompt, hasil)
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('text2img', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'text2img', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'text2img run' })
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['text2img'],
        Alias: ['t2i', 'txt2img', 'texttoimage', 'imagine'],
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
            '⌘ 𝕥𝕖𝕩𝕥𝟚𝕚𝕞𝕘',
            '',
            '❓ Gunakan ;;text2img <prompt> Untuk Membuat Gambar Dari Teks',
            '🖼️ Untuk Mengubah Gambar Pakai ;;img2img <prompt>'
        ],
        proses: ['⏳ Sedang Membuat Gambar, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}