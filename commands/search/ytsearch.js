import axios from 'axios'
import { readFileSync } from 'node:fs'
import { cariLagu, cariVideo } from '../../lib/function/ytsource.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'
import { withRetry } from '../../lib/function/retry.js'
import { pathAset } from '../../lib/function/asset.js'

const LANDSCAPES = () => ['landscape1', 'landscape2', 'landscape3'].map(pathAset)

const fmtDur = (s) => {
    const n = Math.floor(Number(s) || 0)
    if (!n) return '?:??'
    const h = Math.floor(n / 3600)
    const m = Math.floor((n % 3600) / 60)
    const sec = n % 60
    const p = (x) => String(x).padStart(2, '0')
    return h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`
}

const trunc = (t, n = 55) => (String(t ?? '').length > n ? String(t).slice(0, n - 1) + '…' : t)

async function headerVideo(client, thumbUrl) {
    if (!thumbUrl) return null
    try {
        const r = await axios.get(thumbUrl, {
            responseType: 'arraybuffer',
            timeout: 20000,
            headers: { 'User-Agent': 'Mozilla/5.0 Chrome/124.0.0.0', Referer: 'https://www.youtube.com/' }
        })
        const thumb = await jalankanSharp('sharp.thumbCover', {
            buffer: Buffer.from(r.data),
            width: 600,
            height: 600,
            quality: 85
        })
        const up = await client.message.upload(thumb, { type: 'image', mimetype: 'image/jpeg' })
        return {
            hasMediaAttachment: true,
            imageMessage: {
                url: up.url,
                directPath: up.directPath,
                mediaKey: up.mediaKey,
                fileSha256: up.fileSha256,
                fileEncSha256: up.fileEncSha256,
                fileLength: up.fileLength,
                mediaKeyTimestamp: up.mediaKeyTimestamp,
                mimetype: 'image/jpeg',
                jpegThumbnail: thumb,
                width: 600,
                height: 600
            }
        }
    } catch {
        return null
    }
}

async function headerDaftar() {
    const daftar = LANDSCAPES()
    const acak = daftar[Math.floor(Math.random() * daftar.length)]
    const jpegThumbnail = await jalankanSharp('sharp.thumbCover', {
        buffer: readFileSync(acak),
        width: 300,
        height: 170,
        quality: 80
    })
    return jpegThumbnail
}

async function modeInfo(msg, helper) {
    const url = (msg.args ?? []).slice(1).join(' ').trim()
    if (!/^https?:\/\/(www\.)?(youtu\.be|youtube\.com)\//i.test(url)) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.infoSalah.join('\n'))
    }

    const v = await withRetry(() => cariVideo(url), { delayMs: 1000, label: 'ytsearch info' })
    const title = v?.title || 'Video'
    const duration = v?.seconds || 0
    const channel = v?.author || ''
    const thumbUrl = v?.thumbnail || ''
    const info = `🎵 *${title}*\n👤 ${channel}\n⏱ ${fmtDur(duration)}\n\nPilih Mau Unduh Yang Mana:`
    const header = await headerVideo(msg.client, thumbUrl)

    await msg.client.message.send(msg.from, {
        interactiveMessage: {
            ...(header ? { header } : {}),
            body: { text: info },
            footer: { text: channel || 'YouTube' },
            nativeFlowMessage: {
                messageVersion: 1,
                buttons: [
                    { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'Download MP4 🎬', id: `${msg.prefix}yt mp4 ${url}` }) },
                    { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'Download MP3 🔊', id: `${msg.prefix}yt mp3 ${url}` }) }
                ]
            }
        }
    }, msg.opsiReply())

    await msg.react('✅').catch(() => {})
}

async function modeCari(msg, query, helper) {
    const hasil = await cariLagu(query, { limit: 10 })
    const rows = hasil.map((v) => ({
        title: v.title,
        id: v.videoId,
        duration: v.seconds,
        channel: v.author
    })).filter((r) => r.id)

    if (!rows.length) {
        await msg.react('❌').catch(() => {})
        return msg.reply(`${helper.kosong[0]} "${query}"`)
    }

    const jpegThumb = await headerDaftar()
    await msg.client.message.send(msg.from, {
        interactiveMessage: {
            header: {
                hasMediaAttachment: true,
                locationMessage: {
                    jpegThumbnail: jpegThumb,
                    name: '--- 「 YouTube Search 」 ---',
                    address: `"${query}" — ${rows.length} Hasil`
                }
            },
            body: { text: `▶️ *YouTube* — "${query}"\n${rows.length} Hasil · Pilih Videonya:` },
            footer: { text: 'Lain Iwakura Bot' },
            nativeFlowMessage: {
                messageVersion: 1,
                buttons: [{
                    name: 'single_select',
                    buttonParamsJson: JSON.stringify({
                        title: 'Pilih Video',
                        sections: [{
                            title: `Hasil "${query}"`,
                            highlight_label: `${rows.length} Video`,
                            rows: rows.slice(0, 10).map((r, i) => ({
                                header: '',
                                title: `${i + 1}. ${trunc(r.title)}`,
                                description: `⏱ ${fmtDur(r.duration)} — ${trunc(r.channel, 30)}`,
                                rowId: `${msg.prefix}ytsearch info https://youtu.be/${r.id}`,
                                id: `${msg.prefix}ytsearch info https://youtu.be/${r.id}`
                            }))
                        }]
                    })
                }]
            }
        }
    }, msg.opsiReply())

    await msg.react('✅').catch(() => {})
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const sub = (msg.args?.[0] ?? '').toLowerCase()
        const query = (msg.args ?? []).join(' ').trim()

        if (sub === 'info') return await modeInfo(msg, helper)

        if (!query) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        return await modeCari(msg, query, helper)
    } catch (err) {
        if (debugAktif()) logError('ytsearch', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'ytsearch', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'ytsearch run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ytsearch'],
        Alias: ['yts'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕪𝕥𝕤𝕖𝕒𝕣𝕔𝕙', '', '❓ Mencari Video YouTube.', '❓ Sub Command: Info. Contoh: ⌘ Ytsearch Info Tautan Video'],
        infoSalah: ['⚠️ Perintah Info Membutuhkan Tautan YouTube!'],
        kosong: ['⚠️ Tidak Ada Hasil Untuk'],
        proses: ['⏳ Sedang Mencari Video YouTube, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}