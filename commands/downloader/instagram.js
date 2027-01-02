import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { konversi } from '../../lib/function/convert-media.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { downloader as instagramDl } from '../../lib/scraper/instagram-dl.js'

const IG_REF = 'https://www.instagram.com/'
const MAX_MEDIA = 10

const MODES = {
    mp3: 'mp3', audio: 'mp3',
    mp4: 'mp4', video: 'mp4',
    foto: 'foto', photo: 'foto', image: 'foto', img: 'foto', gambar: 'foto',
    all: 'all'
}

const isUrl = (u) => /^https?:\/\/([\w-]+\.)?instagram\.com\/(p|reel|reels|tv)\//i.test(u)

function pisahMode(args) {
    let sisa = (args ?? []).map((a) => a.trim()).filter(Boolean)
    let mode = 'all'
    const asMode = (a) => MODES[String(a ?? '').toLowerCase()]

    if (asMode(sisa[0])) {
        mode = asMode(sisa[0])
        sisa = sisa.slice(1)
    } else {
        const i = sisa.findIndex((a, idx) => idx > 0 && asMode(a))
        if (i !== -1) {
            mode = asMode(sisa[i])
            sisa = sisa.filter((_, idx) => idx !== i)
        }
    }
    return { mode, url: sisa.join(' ') }
}

function pickMedia(body) {
    const list = Array.isArray(body?.data?.media) ? body.data.media : []
    const out = []
    for (const it of list) {
        const url = it?.original || it?.download || it?.url || it?.downloadUrl || ''
        if (!url) continue
        const type = String(it?.type || (/\.mp4(\?|$)/i.test(url) ? 'video' : 'image')).toLowerCase()
        out.push({ url, type: type.includes('video') ? 'video' : 'image' })
    }
    return out
}

function buatCaption(info, url) {
    return captionDownloader('Instagram', [
        ['Author', info?.author?.username ? `@${info.author.username}${info.author.verified ? ' Verified' : ''}` : '-'],
        ['Likes', Number.isFinite(info?.likes) ? info.likes : '-'],
        ['Caption', info?.caption ? String(info.caption).slice(0, 300) : ''],
        ['Url', url]
    ])
}

/**
 * Inti downloader Instagram — dipakai 3 command (Log 530: pisah command):
 *   • instagram.js → `instagram` (semua media, modePaksa 'all')
 *   • igmp4.js     → `igmp4`     (video saja, alias igvideo)
 *   • igmp3.js     → `igmp3`     (audio saja, alias igaudio)
 */
export async function jalankanInstagram(msg, helper, modePaksa = 'all') {
    await msg.react('⏳').catch(() => {})
    try {
        const { mode: modeArg, url } = pisahMode(msg.args)
        const mode = modePaksa ?? modeArg
        if (!isUrl(url)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const [head, body] = await withRetry(() => instagramDl(url), { delayMs: 1000, label: 'instagram scraper' })
        if (head?.status && head.status !== 200) {
            throw new Error(`scraper gagal ${head.status} ${head.response ?? 'unknown'}`)
        }

        const info = body?.data ?? null
        const all = pickMedia(body)
        if (!all.length) throw new Error('hasil kosong, link tidak valid atau akun privat')

        const caption = buatCaption(info, url)
        const videos = all.filter((m) => m.type === 'video')
        const photos = all.filter((m) => m.type === 'image')
        const getBuf = (u) => withRetry(() => fetchBin(u, { referer: IG_REF }), { delayMs: 1000, label: 'instagram media' })

        if (mode === 'mp3') {
            if (!videos.length) throw new Error('postingan ini tidak punya video')
            const buf = await getBuf(videos[0].url)
            if (!buf.length) throw new Error('buffer video kosong')
            const hasil = await konversi('convert.toaudio', { buffer: buf })
            if (!hasil?.buffer?.length) throw new Error('buffer mp3 kosong')
            await msg.client.message.send(msg.from, {
                type: 'audio',
                media: hasil.buffer,
                mimetype: 'audio/mpeg',
                ptt: false
            }, msg.opsiReply())
        } else {
            let media = all
            if (mode === 'mp4') media = videos
            else if (mode === 'foto') media = photos
            if (!media.length) throw new Error(`${mode === 'foto' ? 'foto' : 'video'} tidak ada di hasil`)

            let sent = 0
            for (const m of media.slice(0, MAX_MEDIA)) {
                const buf = await getBuf(m.url)
                if (!buf.length) continue
                await msg.client.message.send(msg.from, {
                    type: m.type,
                    media: buf,
                    mimetype: m.type === 'video' ? 'video/mp4' : 'image/jpeg',
                    caption: sent === 0 ? caption : undefined
                }, msg.opsiReply())
                sent++
            }
            if (!sent) throw new Error('semua media gagal diunduh')
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('instagram', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'instagram', err)).catch(() => {})
    }
}

export async function runAutoInstagram(msg, helper, modePaksa = 'all') {
    return withRetry(() => jalankanInstagram(msg, helper, modePaksa), { delayMs: 1200, label: 'instagram run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['instagram'],
        Alias: ['ig', 'igdl', 'igdownload'],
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
            '⌘ 𝕚𝕟𝕤𝕥𝕒𝕘𝕣𝕒𝕞',
            '',
            '❓ Mengunduh Semua Media Instagram (Foto & Video).',
            '❓ Mau Video Saja: <prefix>igmp4 · Audio Saja: <prefix>igmp3',
            '📌 Contoh: <prefix>ig https://www.instagram.com/reel/xxxx'
        ],
        proses: ['⏳ Sedang Mengunduh Media Instagram, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAutoInstagram(msg, helper, 'all') }
}
