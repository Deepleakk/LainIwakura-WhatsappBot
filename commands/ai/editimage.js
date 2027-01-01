import { img2img } from '../../lib/scraper/deepai-img2img.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

const URL_RE = /^https?:\/\/\S+$/i

function pickImage(target) {
    const m = target?.message || target?.rawMessage || {}
    const raw = m.imageMessage
        || m.documentWithCaptionMessage?.message?.documentMessage
        || m.documentMessage
    if (!raw) return null
    const mime = raw.mimetype || raw.mimeType || ''
    const ext = String(raw.fileName || '').split('.').pop()?.toLowerCase()
    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
        return { target, mime: mime.startsWith('image/') ? mime : 'image/jpeg' }
    }
    return null
}

const mimeOf = (url) => (/\.png(\?|$)/i.test(url) ? 'image/png' : (/\.webp(\?|$)/i.test(url) ? 'image/webp' : 'image/jpeg'))

function pisahArg(args) {
    const urlIdx = args.findIndex((a) => URL_RE.test(a))
    const givenUrl = urlIdx !== -1 ? args[urlIdx] : null
    const prompt = args.filter((_, i) => i !== urlIdx).join(' ').trim()
    return { givenUrl, prompt }
}

async function run(msg, helper) {
    const args = (msg.args ?? []).map((a) => a.trim()).filter(Boolean)
    const { givenUrl, prompt } = pisahArg(args)
    const picked = pickImage(msg.quoted) || pickImage(msg)

    if (!prompt || (!givenUrl && !picked)) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        let imageRef = givenUrl
        if (!imageRef) {
            const buf = await withRetry(() => picked.target.download(), { delayMs: 1500, label: 'editimage download gambar' })
            if (!buf?.length) throw new Error('buffer gambar kosong')
            imageRef = `data:${picked.mime};base64,${buf.toString('base64')}`
        }

        const [res, body] = await withRetry(() => img2img(imageRef, prompt), { delayMs: 1500, label: 'deepai img2img' })
        const out = body?.data?.output
        if (res?.status !== 200 || !out) {
            throw new Error(`DeepAI: ${res?.response ?? 'gagal'} status ${res?.status ?? '?'}`)
        }

        const outBuf = await withRetry(() => fetchBin(out, { referer: 'https://deepai.org/' }), {
            delayMs: 1500,
            label: 'deepai img2img download'
        })
        if (!outBuf.length) throw new Error('buffer hasil kosong')

        await msg.client.message.send(msg.from, {
            type: 'image',
            media: outBuf,
            mimetype: mimeOf(out),
            caption: `🖌️ *DeepAI Img2Img*\n${prompt.substring(0, 200)}`
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('editimage', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'editimage', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'editimage run' })
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['editimage'],
        Alias: ['img2img', 'editimg', 'aiedit'],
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
            '⌘ 𝕖𝕕𝕚𝕥𝕚𝕞𝕒𝕘𝕖',
            '',
            '❓ Reply Gambar Lalu Gunakan ;;editimage <perintah> Untuk Mengeditnya',
            '🔗 Atau Sertakan URL Gambar Publik Di Argumen'
        ],
        proses: ['⏳ Sedang Mengedit Gambar, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}