import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const ORIGIN = 'https://api-cloud.my.id'
const API = `${ORIGIN}/anime/animeplay`
const KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

const fullUrl = (u) => {
    const s = String(u ?? '').trim()
    if (!s) return ''
    return s.startsWith('http') ? s : `${ORIGIN}${s.startsWith('/') ? '' : '/'}${s}`
}

async function run(msg, helper) {
    const id = (msg.args ?? []).join(' ').trim()
    if (!id) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    try {
        const { data } = await axios.get(API, {
            params: { action: 'watch', id, apikey: KEY },
            timeout: 30000
        })
        const d = data?.result ?? data?.data ?? data ?? {}
        const streams = Array.isArray(d.streams) ? d.streams : []
        const baris = []
        for (const s of streams.slice(0, 8)) {
            const q = s.quality ?? s.id ?? 'MP4'
            const st = fullUrl(s.streaming_url ?? s.url)
            const dl = fullUrl(s.download_url)
            if (st) baris.push(`▶️ *${q}* Stream: ${st}`)
            if (dl) baris.push(`⬇️ *${q}* Download: ${dl}`)
        }
        if (!baris.length) throw new Error('Link streaming tidak tersedia untuk episode ini.')

        await msg.reply(`▶️ *${d.seriesSlug ?? id}*\n\n${baris.join('\n')}`)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('animestream', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'animestream', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['animestream'],
        Alias: ['otakudesustream', 'animewatch'],
        Category: ['info'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕒𝕟𝕚𝕞𝕖𝕤𝕥𝕣𝕖𝕒𝕞', '', '❓ Gunakan ;;animestream <id> Untuk Mengambil Link Streaming Anime.'],
        proses: ['⏳ Sedang Mengambil Link Streaming, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
