import axios from 'axios'
import { upscale } from '../../lib/scraper/bigjpg.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

const STYLE_MAP = { art: 'art', anime: 'art', photo: 'photo', foto: 'photo' }
const NOISE_MAP = { none: '-1', low: '0', medium: '1', high: '2', highest: '3', '-1': '-1', '0': '0', '1': '1', '2': '2', '3': '3' }
const SCALE_MAP = { '2x': '1', '4x': '2', '2': '1', '4': '2' }
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

function resolveTargetImage(target) {
    if (!target) return { raw: {}, mime: '', isImage: false }
    const m = target.message || {}
    const doc = m.documentMessage || m.documentWithCaptionMessage?.message?.documentMessage
    const img = m.imageMessage

    const raw = img || doc || m[target.type] || {}
    let mime = raw.mimetype || raw.mimeType || ''

    let isImage = mime.startsWith('image/') && mime !== 'image/webp'
    if (!isImage && raw.fileName) {
        const ext = String(raw.fileName).split('.').pop()?.toLowerCase()
        if (['jpg', 'jpeg', 'png'].includes(ext)) {
            isImage = true
            if (!mime) mime = 'image/jpeg'
        }
    }
    return { raw, mime, isImage }
}

async function unduhHasil(downloadUrl) {
    const res = await withRetry(async () => axios.get(downloadUrl, {
        responseType: 'arraybuffer',
        timeout: 45000,
        headers: {
            'User-Agent': UA,
            Referer: 'https://bigjpg.com/'
        }
    }), {
        delayMs: 2500,
        label: 'bigjpg cdn download'
    })
    return Buffer.from(res.data)
}

async function run(msg, helper) {
    const target = msg.quoted || msg
    const { isImage } = resolveTargetImage(target)

    if (!isImage) return msg.reply(helper.help.join('\n'))

    await msg.react('⏳').catch(() => {})
    try {
        const [a1, a2, a3] = msg.args
        const style = STYLE_MAP[a1?.toLowerCase()] || 'art'
        const noise = NOISE_MAP[a2] ?? '3'
        const x2 = SCALE_MAP[a3?.toLowerCase()] || '1'

        const buffer = await withRetry(() => target.download(), {
            delayMs: 1500,
            label: 'upscale download media'
        })
        if (!buffer?.length || buffer.length < 100) throw new Error('buffer gambar kosong')

        await msg.reply(
            helper.proses[0]
                .replace('<style>', style)
                .replace('<noise>', noise)
                .replace('<scale>', x2 === '1' ? '2x' : '4x')
        )

        const result = await upscale(buffer, { style, noise, x2 })
        const resultBuffer = await unduhHasil(result.download)

        const kb = (resultBuffer.length / 1024).toFixed(1)
        await withRetry(() => msg.client.message.send(msg.from, {
            type: 'image',
            media: resultBuffer,
            mimetype: 'image/jpeg',
            caption: `✨ *AI Image Upscale BigJPG*\n` +
                `📐 Scale: *${result.scale}* | 🎨 Style: *${result.style}* | 🔇 Noise: *${result.noise}*\n` +
                `📦 Ukuran: *${kb} KB*`
        }, msg.opsiReply()), {
            delayMs: 1500,
            label: 'upscale send image'
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('upscale', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'upscale', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'upscale run' })
}

export async function command() {
    const data = {
        Token: 10,
        Name: ['upscale'],
        Alias: ['bigjpg', 'hd', 'hdin'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕦𝕡𝕤𝕔𝕒𝕝𝕖', '', '❓ Memperbesar Gambar Dengan AI BigJPG.', '❓ Contoh: ⌘ Upscale Style Noise Scale', '❓ Style: art, photo. Noise: -1 Sampai 3. Scale: 2x, 4x'],
        proses: ['⏳ Sedang Memproses Upscale <style>, Noise <noise>, Skala <scale>, Mohon Tunggu 30 Sampai 150 Detik...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}