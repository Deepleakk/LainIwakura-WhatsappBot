import axios from 'axios'
import { NativeCarousel } from '../../lib/function/messagebuilder.js'
import { resolveMediaHeader } from '../../lib/function/mediaheader.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { simpanHasil } from '../../lib/function/spotify.js'

const API = 'https://api-cloud.my.id/search/spotify'

async function ambilCover(url) {
    if (!url) return null
    try {
        const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 })
        return await jalankanSharp('sharp.thumbCover', {
            buffer: Buffer.from(res.data),
            width: 500,
            height: 500,
            quality: 80,
            position: 'center'
        })
    } catch {
        return null
    }
}

function kartuSpotify(s, idx, header, prefix) {
    return {
        header,
        body: `🎧 *${idx + 1}. ${s.title ?? '-'}*\n👤 ${s.artist ?? '-'}\n💿 ${s.album ?? '-'} — ⏱️ ${s.duration ?? '-'}`,
        footer: 'Spotify Search',
        nativeFlowMessage: {
            messageParamsJson: '{}',
            buttons: [
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Unduh Audio 🎵',
                        id: `${prefix}spotifydl ${s.url}`
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Buka Spotify 🔗',
                        url: s.url || 'https://open.spotify.com',
                        merchant_url: s.url || 'https://open.spotify.com'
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
        const r = await axios.get(API, { params: { query: q }, timeout: 40000 })
        const hasil = (r.data?.result ?? []).slice(0, 7)
        if (!hasil.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${q}"`)
        }

        const headers = await Promise.all(hasil.map(async (s) => {
            const buf = await ambilCover(s.cover)
            if (!buf) return null
            const h = await resolveMediaHeader(msg.client, 'image', buf).catch(() => null)
            return h?.hasMediaAttachment ? h : null
        }))

        const cards = []
        hasil.forEach((s, i) => {
            if (headers[i]) cards.push(kartuSpotify(s, i, headers[i], msg.prefix))
        })

        let terkirim = null
        if (cards.length) {
            const carousel = new NativeCarousel(msg.client)
            for (const c of cards) carousel.addCard(c)
            terkirim = await carousel.send(msg.from, msg.opsiReply())
        } else {
            const teks = hasil.map((s, i) => `${i + 1}. *${s.title ?? '-'}* — ${s.artist ?? '-'} (${s.duration ?? '-'})\n   ${s.url ?? ''}`).join('\n')
            terkirim = await msg.reply(`🎧 *${q}*\n\n${teks}\n\nBalas Dengan Angka Untuk Mengunduh, Contoh \`1\``)
        }

        const idPesan = terkirim?.key?.id ?? terkirim?.id ?? ''
        if (idPesan) simpanHasil(idPesan, { query: q, hasil })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('spotifysearch', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'spotifysearch', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['spotifysearch'],
        Alias: ['spotisearch', 'spotifys'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕤𝕡𝕠𝕥𝕚𝕗𝕪𝕤𝕖𝕒𝕣𝕔𝕙', '', '❓ Mencari Lagu Spotify Berdasarkan Judul.'],
        kosong: ['⚠️ Tidak Ada Lagu Untuk'],
        proses: ['⏳ Sedang Mencari Lagu Spotify, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
