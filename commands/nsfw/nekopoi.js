import axios from 'axios'
import { NativeCarousel } from '../../lib/function/messagebuilder.js'
import { resolveMediaHeader } from '../../lib/function/mediaheader.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API_V2 = 'https://api-cloud.my.id/anime/nekopoiv2'
const API_V1 = 'https://api-cloud.my.id/anime/nekopoi'
const KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

async function ambilThumb(url) {
    if (!url) return null
    try {
        const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 })
        return await jalankanSharp('sharp.thumbCover', {
            buffer: Buffer.from(res.data),
            width: 500,
            height: 300,
            quality: 80,
            position: 'center'
        })
    } catch {
        return null
    }
}

function kartuNekopoi(x, header, prefix) {
    const url = x.url ?? x.link ?? ''
    return {
        header,
        body: `🔞 *${String(x.title ?? x.name ?? '-').slice(0, 80)}*${x.date ? `\n📅 ${x.date}` : ''}`,
        footer: 'Nekopoi',
        nativeFlowMessage: {
            messageParamsJson: '{}',
            buttons: [
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Detail & Download 📖',
                        id: `${prefix}nekopoi detail ${url}`
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Buka Web 🔗',
                        url: url || 'https://nekopoi.care',
                        merchant_url: url || 'https://nekopoi.care'
                    })
                }
            ]
        }
    }
}

async function run(msg, helper) {
    const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
    const sub = String(args[0] ?? '').toLowerCase()
    const sisa = args.slice(1).join(' ').trim()

    await msg.react('⏳').catch(() => {})
    try {
        if (sub === 'detail' || sub === 'info') {
            if (!sisa) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`Contoh: \`${msg.prefix}nekopoi detail <url>\``)
            }
            const { data } = await axios.get(API_V2, {
                params: { type: 'detail', url: sisa, apikey: KEY },
                timeout: 30000
            })
            const d = data?.result ?? data?.data ?? data ?? {}
            const judul = d.title ?? sisa
            const desk = String(d.synopsis ?? d.sinopsis ?? '').trim().slice(0, 500)
            const streams = Array.isArray(d.streams) ? d.streams.slice(0, 4).join('\n') : ''
            const downloads = Array.isArray(d.downloads)
                ? d.downloads.slice(0, 4).map(dl => {
                    const ls = Array.isArray(dl.links) ? dl.links.slice(0, 3).map(l => `${l.server}: ${l.url}`).join(' | ') : ''
                    return `📦 ${dl.quality ?? 'Link'}\n${ls}`
                }).join('\n')
                : ''
            const teks = [
                `🔞 *${judul}*`,
                desk ? `\n${desk}` : '',
                streams ? `\n▶️ *Stream:*\n${streams}` : '',
                downloads ? `\n⬇️ *Download:*\n${downloads}` : ''
            ].filter(Boolean).join('\n')
            await msg.reply(teks)
            await msg.react('✅').catch(() => {})
            return
        }

        const q = (sub === 'search' ? sisa : args.join(' ')).trim()
        let list = []
        try {
            const { data } = await axios.get(API_V2, {
                params: q ? { type: 'search', q, apikey: KEY } : { type: 'home', apikey: KEY },
                timeout: 30000
            })
            list = data?.result?.results ?? data?.result ?? []
        } catch {}
        if (!Array.isArray(list) || !list.length) {
            const { data } = await axios.get(API_V1, {
                params: q ? { type: 'search', q, apikey: KEY } : { type: 'home', apikey: KEY },
                timeout: 30000
            })
            list = data?.result ?? []
        }

        const items = (Array.isArray(list) ? list : []).slice(0, 7)
        if (!items.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(q ? `Tidak Ada Hasil Untuk "${q}"` : 'Daftar Nekopoi Sedang Kosong.')
        }

        const headers = await Promise.all(items.map(async (item) => {
            const buf = await ambilThumb(item.thumbnail ?? item.cover ?? item.image)
            if (!buf) return null
            const h = await resolveMediaHeader(msg.client, 'image', buf).catch(() => null)
            return h?.hasMediaAttachment ? h : null
        }))

        const cards = []
        items.forEach((item, i) => {
            if (headers[i]) cards.push(kartuNekopoi(item, headers[i], msg.prefix))
        })

        if (cards.length) {
            const carousel = new NativeCarousel(msg.client)
            for (const c of cards) carousel.addCard(c)
            await carousel.send(msg.from, msg.opsiReply())
        } else {
            const teks = items.map((x, i) => `${i + 1}. *${x.title ?? '-'}*\n   \`${msg.prefix}nekopoi detail ${x.url ?? ''}\``).join('\n')
            await msg.reply(`🔞 *Nekopoi${q ? ` — ${q}` : ''}*\n\n${teks}`)
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('nekopoi', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'nekopoi', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['nekopoi'],
        Alias: ['nekopoiv2'],
        Category: ['nsfw'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕟𝕖𝕜𝕠𝕡𝕠𝕚',
            '',
            '❓ Gunakan ;;nekopoi [kata kunci | detail <url>]'
        ],
        proses: ['⏳ Sedang Mengambil Data Nekopoi, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
