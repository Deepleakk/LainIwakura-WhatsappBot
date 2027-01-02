import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { withRetry } from '../../lib/function/retry.js'
import { konversi } from '../../lib/function/convert-media.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { dl as facebookDl } from '../../lib/scraper/facebook-dl.js'
import { pilihTerbaik } from './facebookdl.js'

// `fbaudio` — ekstrak AUDIO (MP3) dari video Facebook (Log 530: pisah dari
// .facebookdl). Video FB diunduh dulu (pilihTerbaik), lalu dikonversi ke
// audio lewat convert-media — pola sama dengan igmp3 / ttmp3.
const isUrl = (u) => /^https?:\/\/([\w-]+\.)*(facebook\.com|fb\.watch|fb\.me|fb\.com)\//i.test(String(u ?? ''))

function buatCaption(d, url) {
    return captionDownloader('Facebook Audio', [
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
        const res = await withRetry(() => facebookDl(url), { delayMs: 1200, label: 'fbaudio info' }).catch(() => null)
        const head = res?.[0]
        const d = res?.[1]?.data
        const best = pilihTerbaik(d?.media)
        if (!best) {
            throw new Error(head?.status && head.status !== 200
                ? `scraper gagal ${head.status} ${head.response ?? 'unknown'}`
                : 'video tidak ditemukan, link privat atau Facebook menolak')
        }

        const caption = buatCaption(d, url)
        const buf = await withRetry(() => fetchBin(best.url, { referer: 'https://www.facebook.com/', timeout: 180000 }), { delayMs: 1500, label: 'fbaudio video' })
        if (!buf?.length) throw new Error('buffer video kosong')

        const hasil = await konversi('convert.toaudio', { buffer: buf })
        if (!hasil?.buffer?.length) throw new Error('buffer mp3 kosong')

        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: hasil.buffer,
            mimetype: 'audio/mpeg',
            ptt: false
        }, msg.opsiReply())
        await msg.reply(caption).catch(() => {})

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('fbaudio', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'fbaudio', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['fbaudio'],
        Alias: ['fbmp3'],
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
            '⌘ 𝕗𝕓𝕒𝕦𝕕𝕚𝕠',
            '',
            '❓ Mengunduh Audio (MP3) Dari Video Facebook.',
            '❓ Mau Video Saja: <prefix>fb',
            '📌 Contoh: <prefix>fbaudio https://www.facebook.com/watch/?v=xxxx'
        ],
        proses: ['⏳ Sedang Mengunduh Audio Facebook, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => withRetry(() => run(msg, helper), { delayMs: 1200, label: 'fbaudio run' }) }
}
