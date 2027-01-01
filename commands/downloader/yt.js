import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { ambilVideoId, daftarKualitas, infoVideo, unduhAudio, unduhVideo } from '../../lib/function/ytsource.js'

const isUrl = (u) => /^https?:\/\/(www\.)?(youtu\.be|youtube\.com)\//i.test(u)

const MUTU = [144, 240, 360, 480, 720, 1080]

function pisahArg(args) {
    let mode = 'both'
    let kualitas = 0
    const sisa = []
    for (const a of args ?? []) {
        const t = String(a ?? '').trim()
        if (!t) continue
        const b = t.toLowerCase()
        if (['mp3', 'mp4', 'audio', 'video', 'a', 'v'].includes(b) && sisa.length === 0) {
            mode = ['mp3', 'audio', 'a'].includes(b) ? 'mp3' : 'mp4'
            continue
        }
        const angka = Number(b.replace(/p$/, ''))
        if (MUTU.includes(angka) && !kualitas) {
            kualitas = angka
            continue
        }
        sisa.push(t)
    }
    return { mode, kualitas, url: sisa.join(' ') }
}

function buatCaption(info, kualitas) {
    return captionDownloader('Youtube', [
        ['Title', info.title || '-'],
        ['Duration', `${info.seconds ?? 0} Seconds`],
        ['Quality', kualitas ? `${kualitas}p` : '-'],
        ['Url', info.url || '']
    ])
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const { mode, kualitas, url } = pisahArg(msg.args)
        if (!isUrl(url) || !ambilVideoId(url)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const info = await withRetry(() => infoVideo(url), { delayMs: 1000, label: 'yt info' })

        if (mode === 'mp3') {
            const audio = await withRetry(() => unduhAudio(url), { delayMs: 1200, label: 'yt mp3' })
            await msg.client.message.send(msg.from, {
                type: 'audio',
                media: audio.buffer,
                mimetype: 'audio/mpeg',
                seconds: Math.max(1, Number(audio.seconds) || Number(info.duration) || 1),
                ptt: false
            }, msg.opsiReply())
            await msg.reply(buatCaption({ ...audio, url }, 0)).catch(() => {})
        } else {
            const video = await withRetry(() => unduhVideo(url, { kualitas }), { delayMs: 1200, label: 'yt mp4' })
            await msg.client.message.send(msg.from, {
                type: 'video',
                media: video.buffer,
                mimetype: 'video/mp4',
                caption: buatCaption({ ...video, url }, video.kualitas || kualitas)
            }, msg.opsiReply())

            if (mode === 'both') {
                const audio = await withRetry(() => unduhAudio(url), { delayMs: 1200, label: 'yt mp3' })
                await msg.client.message.send(msg.from, {
                    type: 'audio',
                    media: audio.buffer,
                    mimetype: 'audio/mpeg',
                    seconds: Math.max(1, Number(audio.seconds) || Number(info.duration) || 1),
                    ptt: false
                }, msg.opsiReply())
            }
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('yt', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'yt', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'yt run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['youtube'],
        Alias: ['yt', 'ytdl', 'youtubedl'],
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
            '⌘ 𝕪𝕠𝕦𝕥𝕦𝕓𝕖',
            '',
            '❓ Gunakan ;;yt <link> Untuk Mengunduh Video Dan Audio YouTube',
            '🎵 Tambahkan mp3 Untuk Audio Saja, Atau 720/1080 Untuk Pilih Resolusi'
        ],
        proses: ['⏳ Sedang Mengunduh YouTube, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}