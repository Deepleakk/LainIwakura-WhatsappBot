import axios from 'axios'
import { balasError, debugAktif, logError, logWarn } from '../../lib/handler/log.js'
import { tebakPlatform, downloader as dltkk } from '../../lib/scraper/dltkk-dl.js'
import { downloader as savetiktok } from '../../lib/scraper/savetiktok-dl.js'
import { downloader as ssstik } from '../../lib/scraper/ssstik-dl.js'
import { namaAman, tanamCoverDanJudul } from '../../lib/function/audio-tag.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'

async function infoTiktok(url) {
    for (const fn of [ssstik, savetiktok]) {
        try {
            const res = await fn(url)
            const body = Array.isArray(res) ? res.find((x) => x?.data) : res
            const d = body?.data
            const item = Array.isArray(d) ? d[0] : d
            if (item) {
                return {
                    title: item.title || item.caption || null,
                    author: item.author || item.creator || null,
                    cover: item.cover || null
                }
            }
        } catch {}
    }
    return { title: null, author: null, cover: null }
}

async function unduhCover(url) {
    if (!url) return null
    try {
        const res = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: 20000,
            headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.tiktok.com/' }
        })
        const buf = Buffer.from(res.data ?? [])
        return buf.length ? buf : null
    } catch {
        return null
    }
}

async function durasiMedia(buffer) {
    try {
        const { bacaTagAudio } = await import('../../lib/function/audio-tag.js')
        const info = await bacaTagAudio(buffer)
        return Math.max(1, Math.round(info.durasi || 0))
    } catch {
        return 0
    }
}

function buatCaption(platform, info, url) {
    return captionDownloader(platform === 'tiktok' ? 'Tiktok' : platform.charAt(0).toUpperCase() + platform.slice(1), [
        ['Title', namaAman(info.title || '') || '-'],
        ['Author', info.author || '-'],
        ['Platform', platform],
        ['Url', url]
    ])
}

async function run(msg, helper) {
    const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
    const url = args.find((a) => /^https?:\/\//i.test(a))
    if (!url) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    const mode = args.find((a) => /^(mp3|mp4|audio|video|a|v)$/i.test(a))?.toLowerCase() ?? 'mp4'
    const mauAudio = ['mp3', 'audio', 'a'].includes(mode)
    const platform = tebakPlatform(url)

    await msg.react('⏳').catch(() => {})
    try {
        if (platform === 'youtube') {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.youtube.join('\n'))
        }

        const info = platform === 'tiktok' ? await infoTiktok(url) : { title: null, author: null, cover: null }

        const [metaUnduh, hasil] = await dltkk(url, { format: mauAudio ? 'mp3' : 'mp4' })
        const berkas = hasil?.data?.[0]
        if (metaUnduh.status !== 200 || !berkas?.stream?.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.gagalUnduh[0]} ${platform}: ${metaUnduh.response}`)
        }

        if (mauAudio) {
            const cover = await unduhCover(info.cover)
            let audio = berkas.stream
            try {
                audio = await tanamCoverDanJudul(audio, {
                    title: info.title || '',
                    artist: info.author || '',
                    cover
                })
            } catch (err) {
                logWarn('aio', `tag audio gagal: ${err.message}`)
            }
            const detik = (await durasiMedia(audio)) || 1
            const { kirimAudio } = await import('../../lib/function/convert-media.js')
            await kirimAudio(msg, audio, { mimetype: berkas.mimetype || 'audio/mpeg', detik })
            await msg.react('🎵').catch(() => {})
            return
        }

        const video = berkas.stream
        const thumb = await unduhCover(info.cover)
        const detik = (await durasiMedia(video)) || 1
        const { kirimVideo } = await import('../../lib/function/convert-media.js')
        await kirimVideo(msg, video, {
            mimetype: berkas.mimetype || 'video/mp4',
            detik,
            caption: buatCaption(platform, info, url),
            thumb: thumb ?? undefined
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('aio', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'aio', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['aio'],
        Alias: ['alldl', 'alldownload'],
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
            '⌘ 𝕒𝕚𝕠',
            '',
            '❓ Gunakan ;;aio <link> Untuk Mengunduh Media Dari Banyak Situs',
            '🎵 Tambahkan mp3 Untuk Mengambil Audionya',
            '🎬 TikTok, Instagram, X, Facebook, Dan Reddit Didukung'
        ],
        youtube: [
            '⚠️ YouTube Tidak Didukung Di Command Ini!',
            'Server Yang Dipakai Membalas Error Untuk YouTube.',
            'Gunakan ;;play Atau ;;yt Untuk YouTube.'
        ],
        gagalUnduh: ['⚠️ Gagal Mengunduh'],
        proses: ['⏳ Sedang Mengunduh Media, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}