import axios from 'axios'
import { NativeCarousel } from '../../lib/function/messagebuilder.js'
import { resolveMediaHeader } from '../../lib/function/mediaheader.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api-cloud.my.id/anime/hanime'
const KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

async function ambilCover(url) {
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

function kartuHanime(x, header, prefix) {
    const slug = x.slug ?? ''
    return {
        header,
        body: `🔞 *${x.title ?? x.name ?? slug}*`,
        footer: 'Hanime',
        nativeFlowMessage: {
            messageParamsJson: '{}',
            buttons: [
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Detail 📖',
                        id: `${prefix}hanime detail ${slug}`
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: 'Buka Link 🔗',
                        url: x.url || 'https://hanime.tv',
                        merchant_url: x.url || 'https://hanime.tv'
                    })
                }
            ]
        }
    }
}

async function run(msg, helper) {
    const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
    const sub = String(args[0] ?? 'home').toLowerCase()
    const sisa = args.slice(1).join(' ').trim()

    await msg.react('⏳').catch(() => {})
    try {
        if (sub === 'detail' || sub === 'info') {
            if (!sisa) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`Contoh: \`${msg.prefix}hanime detail <slug>\``)
            }
            const { data } = await axios.get(API, {
                params: { type: 'detail', slug: sisa, apikey: KEY },
                timeout: 30000
            })
            const d = data?.result?.data ?? data?.result ?? data?.data ?? {}
            const judul = d.title ?? d.name ?? sisa
            const desk = String(d.description ?? d.synopsis ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 600)
            const tags = Array.isArray(d.tags) ? d.tags.map(t => t.text ?? t).join(', ') : ''
            const teks = [
                `🔞 *${judul}*`,
                tags ? `🏷️ ${tags}` : '',
                desk ? `\n${desk}` : '',
                d.url ? `\n🔗 ${d.url}` : ''
            ].filter(Boolean).join('\n')
            const cover = d.cover ?? d.cover_url ?? d.poster_url ?? ''
            if (cover) {
                try {
                    const img = await axios.get(cover, { responseType: 'arraybuffer', timeout: 15000 })
                    await msg.client.message.send(msg.from, {
                        type: 'image', media: Buffer.from(img.data), mimetype: 'image/jpeg', caption: teks
                    }, msg.opsiReply())
                    await msg.react('✅').catch(() => {})
                    return
                } catch {}
            }
            await msg.reply(teks)
            await msg.react('✅').catch(() => {})
            return
        }

        const isSearch = sub === 'search' || (sub !== 'home' && args.length > 0)
        const q = isSearch ? (sub === 'search' ? sisa : args.join(' ').trim()) : ''
        if (isSearch && !q) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`Contoh: \`${msg.prefix}hanime search <kata kunci>\``)
        }

        const params = isSearch ? { type: 'search', q, apikey: KEY } : { type: 'home', apikey: KEY }
        const { data } = await axios.get(API, { params, timeout: 30000 })
        const list = (data?.result?.data ?? data?.result ?? data?.data ?? []).slice(0, 7)

        if (!Array.isArray(list) || !list.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(isSearch ? `Tidak Ada Hasil Untuk "${q}"` : 'Daftar Hanime Sedang Kosong.')
        }

        const headers = await Promise.all(list.map(async (item) => {
            const buf = await ambilCover(item.cover ?? item.cover_url ?? item.thumbnail)
            if (!buf) return null
            const h = await resolveMediaHeader(msg.client, 'image', buf).catch(() => null)
            return h?.hasMediaAttachment ? h : null
        }))

        const cards = []
        list.forEach((item, i) => {
            if (headers[i]) cards.push(kartuHanime(item, headers[i], msg.prefix))
        })

        if (cards.length) {
            const carousel = new NativeCarousel(msg.client)
            for (const c of cards) carousel.addCard(c)
            await carousel.send(msg.from, msg.opsiReply())
        } else {
            const teks = list.map((x, i) => `${i + 1}. *${x.title ?? x.name ?? '-'}*\n   \`${msg.prefix}hanime detail ${x.slug ?? ''}\``).join('\n')
            await msg.reply(`🔞 *Hanime${isSearch ? ` — ${q}` : ''}*\n\n${teks}`)
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('hanime', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'hanime', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['hanime'],
        Alias: ['hanimehome'],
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
            '⌘ 𝕙𝕒𝕟𝕚𝕞𝕖',
            '',
            '❓ Gunakan ;;hanime [home | search <q> | detail <slug>]'
        ],
        proses: ['⏳ Sedang Mengambil Data Hanime, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
