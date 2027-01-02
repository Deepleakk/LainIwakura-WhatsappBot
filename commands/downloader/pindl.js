import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { withRetry } from '../../lib/function/retry.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { dl as pinterestDl } from '../../lib/scraper/pinterest-dl.js'

// `pindl` — download pin Pinterest by URL (gambar / video) — Log 530:
// dipisah dari `.pinterest` (yang khusus search). Sumber: PinResource API.
const isUrl = (u) => /^https?:\/\/([\w-]+\.)*(pinterest\.[a-z.]+|pin\.it)\//i.test(String(u ?? ''))

function buatCaption(d, url) {
    return captionDownloader('Pinterest', [
        ['Title', String(d?.title || 'Pinterest').trim().slice(0, 120)],
        ['Author', d?.author ? `@${d.author}` : '-'],
        ['Duration', d?.duration ? `${d.duration} Seconds` : '-'],
        ['Url', url]
    ])
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const url = (msg.args ?? []).find((a) => /^https?:\/\//i.test(a)) ?? ''
        if (!isUrl(url)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const [head, body] = await withRetry(() => pinterestDl(url), { delayMs: 1000, label: 'pindl info' })
        const d = body?.data
        if (head?.status !== 200 || !d || (!d.video && !d.image)) {
            throw new Error(head?.response || 'pin tidak ditemukan, link privat atau Pinterest menolak')
        }

        const caption = buatCaption(d, url)
        if (d.video) {
            const buf = await withRetry(() => fetchBin(d.video, { referer: 'https://www.pinterest.com/', timeout: 180000 }), { delayMs: 1500, label: 'pindl video' })
            if (!buf?.length) throw new Error('buffer video kosong')
            await msg.client.message.send(msg.from, {
                type: 'video',
                media: buf,
                mimetype: 'video/mp4',
                caption
            }, msg.opsiReply())
        } else {
            const buf = await withRetry(() => fetchBin(d.image, { referer: 'https://www.pinterest.com/', timeout: 120000 }), { delayMs: 1500, label: 'pindl gambar' })
            if (!buf?.length) throw new Error('buffer gambar kosong')
            const mimetype = /\.png(\?|$)/i.test(d.image) ? 'image/png' : (/\.webp(\?|$)/i.test(d.image) ? 'image/webp' : 'image/jpeg')
            await msg.client.message.send(msg.from, {
                type: 'image',
                media: buf,
                mimetype,
                caption
            }, msg.opsiReply())
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('pindl', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'pindl', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['pindl'],
        Alias: ['pinterestdl'],
        Category: ['downloader'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕡𝕚𝕟𝕕𝕝',
            '',
            '❓ Mengunduh Gambar Atau Video Dari Link Pin Pinterest.',
            '📌 Contoh: <prefix>pindl https://www.pinterest.com/pin/123456789/'
        ],
        proses: ['⏳ Sedang Mengunduh Media Pinterest, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => withRetry(() => run(msg, helper), { delayMs: 1200, label: 'pindl run' }) }
}
