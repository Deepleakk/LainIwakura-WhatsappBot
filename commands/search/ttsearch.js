import axios from 'axios'
import { NativeCarousel } from '../../lib/function/messagebuilder.js'
import { resolveMediaHeader } from '../../lib/function/mediaheader.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api-cloud.my.id/search/tiktoksv4'

const ringkas = (n) => (!n ? '0' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n))

async function ambilThumb(url) {
    if (!url) return null
    try {
        const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 })
        return await jalankanSharp('sharp.thumbCover', {
            buffer: Buffer.from(res.data),
            width: 500,
            height: 700,
            quality: 80,
            position: 'center'
        })
    } catch {
        return null
    }
}

function kartuTikTok(v, idx, header, prefix) {
    const judul = String(v.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 70) || 'Tanpa Judul'
    return {
        header,
        body: `🎬 *${v.index ?? idx + 1}. ${judul}*\n👤 @${v.author?.username ?? '-'}\n▶️ ${ringkas(v.stats?.plays)} — ❤️ ${ringkas(v.stats?.likes)} — ⏱️ ${v.duration ?? '-'}`,
        footer: 'TikTok Search',
        nativeFlowMessage: {
            messageParamsJson: '{}',
            buttons: [
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Unduh Video 🎬',
                        id: `${prefix}tiktok ${v.tiktok_url}`
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Buka TikTok 🔗',
                        url: v.tiktok_url || 'https://www.tiktok.com',
                        merchant_url: v.tiktok_url || 'https://www.tiktok.com'
                    })
                }
            ]
        }
    }
}

async function run(msg, helper) {
    const q = (msg.args ?? []).join(' ').trim()
    if (!q) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('🔎').catch(() => {})
    try {
        const r = await axios.get(API, { params: { query: q }, timeout: 60000 })
        const video = (r.data?.videos ?? []).slice(0, 7)
        if (!video.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${q}"`)
        }

        const headers = await Promise.all(video.map(async (v) => {
            const buf = await ambilThumb(v.cover_url)
            if (!buf) return null
            const h = await resolveMediaHeader(msg.client, 'image', buf).catch(() => null)
            return h?.hasMediaAttachment ? h : null
        }))

        const cards = []
        video.forEach((v, i) => {
            if (headers[i]) cards.push(kartuTikTok(v, i, headers[i], msg.prefix))
        })

        if (cards.length) {
            const carousel = new NativeCarousel(msg.client)
            for (const c of cards) carousel.addCard(c)
            await carousel.send(msg.from, msg.opsiReply())
        } else {
            const teks = video.map((v, i) => `${i + 1}. *${String(v.title ?? 'Tanpa Judul').slice(0, 50)}* (@${v.author?.username ?? '-'})\n   ${v.tiktok_url ?? ''}`).join('\n')
            await msg.reply(`🎬 *TikTok: ${q}*\n\n${teks}`)
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('ttsearch', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'ttsearch', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ttsearch'],
        Alias: ['tiktoksearch', 'ttsv4'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕥𝕥𝕤𝕖𝕒𝕣𝕔𝕙', '', '❓ Mencari Video TikTok Berdasarkan Kata Kunci.'],
        kosong: ['⚠️ Tidak Ada Video Untuk'],
        proses: ['⏳ Sedang Mencari Video TikTok, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
