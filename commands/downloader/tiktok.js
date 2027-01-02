import axios from 'axios'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { buatThumbFrame } from '../../lib/function/thumbnail.js'

const API = 'https://api-cloud.my.id/downloader/tiktok'

const isUrl = (u) => /^https?:\/\/([\w-]+\.)*(tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com)\//i.test(u)

async function ambilInfo(url) {
    const r = await withRetry(() => axios.get(API, {
        params: { url },
        timeout: 60000,
        validateStatus: () => true
    }), { delayMs: 1000, label: 'tiktok api' })

    const d = r?.data?.result
    if (!d) {
        const alasan = r?.data?.error || r?.data?.message || `HTTP ${r?.status ?? '?'}`
        throw new Error(`API TikTok: ${alasan}`)
    }
    return d
}

function buatCaption(info) {
    return captionDownloader('Tiktok', [
        ['Title', info.title || '-'],
        ['Author', info.author || '-'],
        ['Username', info.username || '-'],
        ['Region', info.region || '-'],
        ['Duration', `${info.duration ?? 0} Seconds`]
    ])
}

function pilihVideo(info) {
    if (Array.isArray(info.images) && info.images.length) return ''
    return info.hd || info.no_watermark || info.with_watermark ||
        (Array.isArray(info.download) ? info.download[0] : '') || ''
}

async function ambilVideo(url) {
    const video = await withRetry(() => fetchBin(url), { delayMs: 1000, label: 'tiktok mp4' })
    if (!video?.length) throw new Error('buffer mp4 kosong')
    return video
}

async function ambilAudio(info, videoBuf) {
    if (info.music) {
        try {
            const audio = await withRetry(() => fetchBin(info.music), { delayMs: 1000, label: 'tiktok mp3' })
            if (audio?.length) return audio
        } catch {}
    }
    if (videoBuf?.length) {
        const { konversi } = await import('../../lib/function/convert-media.js')
        const hasil = await konversi('convert.toaudio', { buffer: videoBuf })
        if (hasil?.buffer?.length) return hasil.buffer
    }
    return null
}

async function kirimGambar(msg, info, caption) {
    const gambar = []
    for (const link of info.images) {
        const buf = await withRetry(() => fetchBin(link), { delayMs: 800, label: 'tiktok foto' }).catch(() => null)
        if (buf?.length) gambar.push({ buffer: buf, mimetype: 'image/jpeg' })
    }
    if (!gambar.length) throw new Error('semua foto gagal diunduh')
    const { kirimKumpulanGambar } = await import('../../lib/function/kirim-gambar.js')
    await kirimKumpulanGambar(msg, gambar, { caption })
}

/**
 * Inti downloader TikTok — dipakai 3 command (Log 530: pisah command):
 *   • tiktok.js → `tiktok` (video/foto + audio sekaligus, modePaksa 'both')
 *   • ttmp4.js  → `ttmp4`  (video/foto saja, alias ttvideo)
 *   • ttmp3.js  → `ttmp3`  (audio saja, alias ttaudio)
 */
export async function jalankanTiktok(msg, helper, modePaksa = 'both') {
    await msg.react('⏳').catch(() => {})
    try {
        let args = (msg.args ?? []).map((a) => a.trim()).filter(Boolean)
        // Token mode di argumen tetap dibuang biar URL bersih, tapi mode
        // ditentukan command (modePaksa).
        if (['mp3', 'mp4'].includes(args[0]?.toLowerCase())) args = args.slice(1)
        const mode = modePaksa
        const url = args.join(' ')
        if (!isUrl(url)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const info = await ambilInfo(url)
        const caption = buatCaption(info)
        const foto = Array.isArray(info.images) && info.images.length
        const perluVideo = mode === 'mp4' || mode === 'both'
        const perluAudio = mode === 'mp3' || mode === 'both'

        let videoBuf = null
        if (!foto) {
            const videoUrl = pilihVideo(info)
            if (videoUrl && (perluVideo || perluAudio)) videoBuf = await ambilVideo(videoUrl)
        }

        if (perluAudio) {
            const audio = await ambilAudio(info, videoBuf)
            if (audio?.length) {
                await msg.client.message.send(msg.from, {
                    type: 'audio',
                    media: audio,
                    mimetype: 'audio/mpeg',
                    ptt: false
                }, msg.opsiReply())
            } else if (mode === 'mp3') {
                throw new Error('audio tidak tersedia dari hasil ini')
            }
        }

        if (perluVideo) {
            if (foto) {
                await kirimGambar(msg, info, caption)
            } else if (videoBuf?.length) {
                // Log 539: thumbnail frame pertama eksplisit (hook send juga
                // tempel kalau kosong, tapi ini memastikan video TikTok tidak abu-abu).
                const jpegThumbnail = await buatThumbFrame(videoBuf).catch(() => undefined)
                await msg.client.message.send(msg.from, {
                    type: 'video',
                    media: videoBuf,
                    mimetype: 'video/mp4',
                    caption,
                    ...(jpegThumbnail ? { jpegThumbnail } : {})
                }, msg.opsiReply())
            } else {
                throw new Error('video tidak ada di hasil')
            }
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('tiktok', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tiktok', err)).catch(() => {})
    }
}

export async function runAutoTiktok(msg, helper, modePaksa = 'both') {
    return withRetry(() => jalankanTiktok(msg, helper, modePaksa), { delayMs: 1200, label: 'tiktok run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['tiktok'],
        Alias: ['tt', 'ttdl', 'tiktokdl'],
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
            '⌘ 𝕋𝕚𝕜𝕥𝕠𝕜',
            '',
            '❓ Mengunduh Video Atau Foto Dan Audio TikTok Sekaligus.',
            '❓ Mau Video Saja: <prefix>ttmp4 · Audio Saja: <prefix>ttmp3',
            '📌 Contoh: <prefix>tiktok https://vt.tiktok.com/xxxx'
        ],
        proses: ['⏳ Sedang Mengunduh TikTok, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAutoTiktok(msg, helper, 'both') }
}
