import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api-cloud.my.id/anime/animeplay'
const KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

async function run(msg, helper) {
    const id = (msg.args ?? []).join(' ').trim()
    if (!id) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    try {
        const { data } = await axios.get(API, {
            params: { action: 'detail', id, apikey: KEY },
            timeout: 30000
        })
        const d = data?.result ?? data?.data ?? data ?? {}
        const judul = d.title ?? d.name ?? id
        const sinopsis = String(d.synopsis ?? d.description ?? '').trim().slice(0, 700)
        const eps = Array.isArray(d.episodes) ? d.episodes : []
        const daftarEp = eps.slice(0, 12).map((e, i) => {
            const epId = e.id ?? ''
            return `${i + 1}. ${e.title ?? `Episode ${e.number ?? i + 1}`}${epId ? `\n   \`${msg.prefix}animestream ${epId}\`` : ''}`
        }).join('\n')

        const teks = [
            `🎌 *${judul}*`,
            d.type ? `📺 Tipe: ${d.type}` : '',
            d.status_anime ? `📡 Status: ${d.status_anime}` : '',
            d.total_episode ? `🎞️ Episode: ${d.total_episode}` : '',
            d.duration ? `⏱️ Durasi: ${d.duration}` : '',
            d.studio ? `🏢 Studio: ${d.studio}` : '',
            Array.isArray(d.genres) && d.genres.length ? `🏷️ Genre: ${d.genres.join(', ')}` : '',
            sinopsis ? `\n${sinopsis}` : '',
            daftarEp ? `\n📺 *Daftar Episode (${eps.length}):*\n${daftarEp}` : ''
        ].filter(Boolean).join('\n')

        const poster = d.image_url ?? d.thumbnail ?? d.poster ?? ''
        if (poster) {
            try {
                const img = await axios.get(poster, { responseType: 'arraybuffer', timeout: 15000 })
                await msg.client.message.send(msg.from, {
                    type: 'image', media: Buffer.from(img.data), mimetype: 'image/jpeg', caption: teks
                }, msg.opsiReply())
                await msg.react('✅').catch(() => {})
                return
            } catch {}
        }

        await msg.reply(teks)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('animedetail', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'animedetail', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['animedetail'],
        Alias: ['otakudesudetail', 'otakudetail'],
        Category: ['info'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕒𝕟𝕚𝕞𝕖𝕕𝕖𝕥𝕒𝕚𝕝', '', '❓ Gunakan ;;animedetail <id> Untuk Melihat Detail Anime.'],
        proses: ['⏳ Sedang Mengambil Detail Anime, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
