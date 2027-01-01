import { imageToImage, uploadImage, uploadImageEzmaker, getProvider } from '../../lib/scraper/imagegen.js'
import { downloadMediaBuffer } from '../../lib/handler/mediafetch.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { kirimGambar } from './text2img.js'

const URL_RE = /^https?:\/\/\S+$/i
const MAKS_PROMPT = 600
const EXT_GAMBAR = ['jpg', 'jpeg', 'png', 'webp', 'gif']

const labelProvider = (provider) => (provider === 'ezmaker' ? 'ezmaker.ai' : 'Pollinations')

const bukaEnvelope = (m) =>
    m?.documentWithCaptionMessage?.message ??
    m?.viewOnceMessage?.message ??
    m?.viewOnceMessageV2?.message ??
    m?.ephemeralMessage?.message ??
    m

export function pisahkanArgumen(args = []) {
    const bersih = (Array.isArray(args) ? args : []).map((a) => String(a ?? '').trim()).filter(Boolean)
    const urlIdx = bersih.findIndex((a) => URL_RE.test(a))
    return {
        prompt: bersih.filter((_, i) => i !== urlIdx).join(' ').trim().slice(0, MAKS_PROMPT),
        url: urlIdx === -1 ? '' : bersih[urlIdx]
    }
}

export function ambilGambarMentah(msg) {
    for (const pesan of [msg?.quoted?.message, msg?.message]) {
        const m = bukaEnvelope(pesan)
        if (!m) continue
        if (m.imageMessage) return { key: 'imageMessage', raw: m.imageMessage }
        if (m.documentMessage) {
            const doc = m.documentMessage
            const mime = String(doc.mimetype || doc.mimeType || '')
            const ext = String(doc.fileName || '').split('.').pop()?.toLowerCase()
            if (mime.startsWith('image/') || EXT_GAMBAR.includes(ext)) {
                return { key: 'documentMessage', raw: doc }
            }
        }
    }
    return null
}

export async function ambilGambar(msg) {
    const picked = ambilGambarMentah(msg)
    if (!picked) return null
    return downloadMediaBuffer(msg.client, { [picked.key]: picked.raw }, msg.event)
}

export function susunCaption(prompt, { width, height, provider } = {}) {
    const ukuran = width && height ? ` · ${width}×${height}` : ''
    return `🖼️ *Img2Img* · ${labelProvider(provider)}${ukuran}\n${String(prompt ?? '').slice(0, 200)}`
}

async function run(msg, helper) {
    const { prompt, url } = pisahkanArgumen(msg.args ?? [])

    if (!prompt) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    if (!url && !ambilGambarMentah(msg)) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.tanpaGambar.join('\n'))
    }

    const provider = getProvider()
    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        let sumberUrl = url
        if (!sumberUrl) {
            const buf = await withRetry(() => ambilGambar(msg), {
                delayMs: 1500,
                label: 'img2img download gambar'
            })
            if (!buf?.length) throw new Error('buffer gambar sumber kosong')
            sumberUrl = await withRetry(
                () => (provider === 'ezmaker' ? uploadImageEzmaker(buf) : uploadImage(buf)),
                { delayMs: 1500, label: `img2img host gambar ${provider}` }
            )
        }

        const [res, body] = await withRetry(() => imageToImage(prompt, sumberUrl), {
            delayMs: 1500,
            label: 'img2img'
        })
        const hasil = body?.data
        if (res?.status !== 200 || !hasil?.buffer?.length) {
            throw new Error(`${labelProvider(hasil?.provider ?? provider)} img2img: ${res?.response ?? 'gagal'} status ${res?.status ?? '?'}`)
        }

        await kirimGambar(msg, hasil.buffer, {
            mimetype: hasil.mimetype || 'image/jpeg',
            caption: susunCaption(prompt, hasil)
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('img2img', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'img2img', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'img2img run' })
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['img2img'],
        Alias: ['i2i'],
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
            '⌘ 𝕚𝕞𝕘𝟚𝕚𝕞𝕘',
            '',
            '❓ Reply Gambar Lalu Gunakan ;;img2img <prompt> Untuk Mengubah Gaya Gambar',
            '🔗 Bisa Juga <prompt> <url> Tanpa Reply Gambar',
            '🎨 Untuk Teks Saja Pakai ;;text2img'
        ],
        tanpaGambar: ['⚠️ Gambar Sumber Tidak Ditemukan!', 'Reply Gambar Lalu Kirim Ulang Perintahnya.', '🎨 Untuk Teks Saja Pakai ;;text2img'],
        proses: ['⏳ Sedang Mengubah Gambar, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}