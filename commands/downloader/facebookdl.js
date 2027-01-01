import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { withRetry } from '../../lib/function/retry.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { dl as facebookDl } from '../../lib/scraper/facebook-dl.js'

const MAX_KIRIM = 64 * 1024 * 1024

const isUrl = (u) => /^https?:\/\/([\w-]+\.)*(facebook\.com|fb\.watch|fb\.me|fb\.com)\//i.test(String(u ?? ''))

const HUMAN = (n) => (!n ? '-' : n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`)

export function pilihTerbaik(media) {
    const list = (Array.isArray(media) ? media : []).filter((m) => m?.url)
    if (!list.length) return null
    const skor = (m) => {
        const q = String(m.quality ?? '').toLowerCase()
        const hd = /hd|720|1080/.test(q) ? 100000 : 0
        return hd + (Number(m.height) || 0) * 10 + (Number(m.width) || 0)
    }
    return [...list].sort((a, b) => skor(b) - skor(a))[0]
}

function buatCaption(d, url) {
    return captionDownloader('Facebook', [
        ['Title', String(d?.title || 'Facebook').trim()],
        ['Author', d?.author || '-'],
        ['Duration', d?.duration ? `${d.duration} Seconds` : '-'],
        ['Url', url]
    ])
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const url = (msg.args ?? []).join(' ').trim()
        if (!isUrl(url)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const res = await withRetry(() => facebookDl(url), { delayMs: 1200, label: 'facebookdl info' }).catch(() => null)
        const head = res?.[0]
        const d = res?.[1]?.data
        const best = pilihTerbaik(d?.media)
        if (!best) {
            throw new Error(head?.status && head.status !== 200
                ? `scraper gagal ${head.status} ${head.response ?? 'unknown'}`
                : 'video tidak ditemukan, link privat atau Facebook menolak')
        }

        const caption = buatCaption(d, url)
        const buf = await withRetry(() => fetchBin(best.url, { referer: 'https://www.facebook.com/', timeout: 180000 }), { delayMs: 1500, label: 'facebookdl video' })
        if (!buf?.length) throw new Error('buffer video kosong')

        if (buf.length > MAX_KIRIM) {
            await msg.reply([caption, '', `Video ${HUMAN(buf.length)} Melewati Batas WhatsApp`, best.url].join('\n'))
        } else {
            await msg.client.message.send(msg.from, {
                type: 'video',
                media: buf,
                mimetype: 'video/mp4',
                caption
            }, msg.opsiReply())
        }

        if (debugAktif()) {
            logError('[facebookdl]', JSON.stringify({
                jid: msg.from,
                quality: best.quality ?? null,
                bytes: buf.length,
                mode: buf.length > MAX_KIRIM ? 'link' : 'video'
            }))
        }
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('facebookdl', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'facebookdl', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['facebookdl'],
        Alias: ['fbdl', 'fb', 'facebook'],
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
            '⌘ 𝕗𝕒𝕔𝕖𝕓𝕠𝕠𝕜𝕕𝕝',
            '',
            '❓ Gunakan ;;facebookdl <link> Untuk Mengunduh Video Facebook'
        ],
        proses: ['⏳ Sedang Mengunduh Video Facebook, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}