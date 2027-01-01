import axios from 'axios'
import { balasError, debugAktif, logError, logWarn } from '../../lib/handler/log.js'
import { cropLandscape } from '../../lib/function/linkpreview.js'
import { withRetry } from '../../lib/function/retry.js'
import { httpsV4 } from '../../lib/function/net-v4.js'
import { cariLagu, cariVideo, unduhAudio, urlThumbnail, ambilVideoId } from '../../lib/function/ytsource.js'

const UA_THUMB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36'

const fmtDur = (s) => {
    const n = Math.floor(Number(s) || 0)
    const m = Math.floor(n / 60)
    const sec = n % 60
    return `${m}:${String(sec).padStart(2, '0')}`
}

function buatInfo({ title, channel, duration, link, proses }) {
    return `🔗 ${link}\n📜 *${title}*${channel ? `\n👤 ${channel}` : ''}\n⏱ ${fmtDur(duration)}${proses ? `\n\n${proses}` : ''}`
}

async function ambilThumb(id, thumbUrl) {
    const galatThumb = []
    const grab = async (url) => {
        const r = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: 15000,
            httpsAgent: httpsV4,
            headers: { 'User-Agent': UA_THUMB, Referer: 'https://www.youtube.com/' }
        })
        return cropLandscape(Buffer.from(r.data))
    }
    const daftar = [
        id && `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
        thumbUrl,
        urlThumbnail(id)
    ].filter(Boolean)

    for (const u of daftar) {
        try {
            return await grab(u)
        } catch (err) {
            galatThumb.push(`${String(u).split('/').pop()}: ${String(err?.message ?? err).slice(0, 90)}`)
        }
    }
    logWarn('play', `thumbnail YouTube gagal (${galatThumb.join(' | ') || 'tidak ada URL'}), linkpreview tanpa thumbnail`)
    return null
}

async function ambilMeta(query) {
    const idLangsung = ambilVideoId(query)
    if (idLangsung) {
        const v = await cariVideo(idLangsung)
        return { videoUrl: v.url || `https://youtu.be/${idLangsung}`, title: v.title || query, id: idLangsung, duration: v.seconds, channel: '', thumbUrl: v.thumbnail }
    }
    const hasil = await cariLagu(query, { limit: 1 })
    const v = hasil[0]
    if (!v) return null
    return { videoUrl: v.url || `https://youtu.be/${v.videoId}`, title: v.title || query, id: v.videoId, duration: v.seconds, channel: v.author || '', thumbUrl: v.thumbnail }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const query = (msg.args ?? []).join(' ').trim()
        if (!query) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const meta = await ambilMeta(query)
        if (!meta?.videoUrl) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${query}"`)
        }

        const teksInfo = buatInfo({
            title: meta.title,
            channel: meta.channel,
            duration: meta.duration,
            link: meta.videoUrl,
            proses: helper.proses.join('\n')
        })

        const thumb = await ambilThumb(meta.id, meta.thumbUrl)

        await msg.client.message.send(msg.from, {
            type: 'text',
            text: teksInfo,
            linkPreview: {
                matchedText: meta.videoUrl,
                previewType: 1,
                title: meta.title,
                description: `${meta.channel || 'YouTube'} — ${fmtDur(meta.duration)}`.slice(0, 300),
                ...(thumb ? { thumbnail: { bytes: thumb.bytes, width: thumb.w, height: thumb.h } } : {})
            }
        }, msg.opsiReply())

        const hasil = await withRetry(() => unduhAudio(meta.videoUrl), { delayMs: 1200, label: 'play audio' })
        if (!hasil?.buffer?.length) throw new Error('buffer audio kosong')

        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: hasil.buffer,
            mimetype: 'audio/mpeg',
            seconds: Math.max(1, Number(hasil.seconds) || Number(meta.duration) || 1),
            ptt: false
        }, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('play', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'play', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'play run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['play'],
        Alias: ['playaudio', 'song'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕡𝕝𝕒𝕪',
            '',
            '❓ Gunakan ;;play <judul|link> Untuk Mencari Dan Mengunduh Audio YouTube',
            '🎵 Hasil Berupa MP3'
        ],
        kosong: ['⚠️ Tidak Ada Hasil Untuk'],
        proses: ['⏳ Sedang Mengunduh Audio YouTube, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}