import axios from 'axios'
import { NativeCarousel } from '../../lib/function/messagebuilder.js'
import { resolveMediaHeader } from '../../lib/function/mediaheader.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api-cloud.my.id/anime/animeplay'
const KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

async function ambilPoster(url) {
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

function kartuAnime(item, header, prefix) {
    const id = item.id ?? item.slug ?? ''
    const judul = item.title ?? '-'
    const skor = item.rating ?? item.score ?? ''
    const tipe = item.type ?? ''
    const st = item.status ?? ''
    return {
        header,
        body: `🎬 *${judul}*${skor ? `\n⭐ ${skor}` : ''}${tipe ? ` — 📺 ${tipe}` : ''}${st ? ` (${st})` : ''}`,
        footer: 'Anime Search',
        nativeFlowMessage: {
            messageParamsJson: '{}',
            buttons: [
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Lihat Detail 📖',
                        id: `${prefix}animedetail ${id}`
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Buka Web 🌐',
                        url: item.url || 'https://v10.animekompi.sbs',
                        merchant_url: item.url || 'https://v10.animekompi.sbs'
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

    await msg.react('⏳').catch(() => {})
    try {
        const { data } = await axios.get(API, {
            params: { action: 'search', q, apikey: KEY },
            timeout: 30000
        })
        const rawList = data?.results ?? data?.result?.results ?? data?.result ?? data?.data ?? []
        const list = (Array.isArray(rawList) ? rawList : []).slice(0, 7)
        if (!list.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${q}"`)
        }

        const headers = await Promise.all(list.map(async (item) => {
            const buf = await ambilPoster(item.image_url ?? item.thumbnail ?? item.poster)
            if (!buf) return null
            const h = await resolveMediaHeader(msg.client, 'image', buf).catch(() => null)
            return h?.hasMediaAttachment ? h : null
        }))

        const cards = []
        list.forEach((item, i) => {
            if (headers[i]) cards.push(kartuAnime(item, headers[i], msg.prefix))
        })

        if (cards.length) {
            const carousel = new NativeCarousel(msg.client)
            for (const c of cards) carousel.addCard(c)
            await carousel.send(msg.from, msg.opsiReply())
        } else {
            const teks = list.map((a, i) => `${i + 1}. *${a.title ?? '-'}*${a.rating ? ` ⭐${a.rating}` : ''}\n   \`${msg.prefix}animedetail ${a.id ?? ''}\``).join('\n')
            await msg.reply(`🎌 *Anime: ${q}*\n\n${teks}`)
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('animesearch', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'animesearch', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['animesearch'],
        Alias: ['otakudesusearch', 'otakusearch', 'animes'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕒𝕟𝕚𝕞𝕖𝕤𝕖𝕒𝕣𝕔𝕙', '', '❓ Mencari Judul Anime Berdasarkan Kata Kunci.'],
        kosong: ['⚠️ Tidak Ada Anime Untuk'],
        proses: ['⏳ Sedang Mencari Anime, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
