import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const SUMBER = [
    async () => {
        const { data } = await axios.get('https://nekos.best/api/v2/waifu', { timeout: 15000 })
        const item = data?.results?.[0]
        return item?.url ? { url: item.url, artist: item.artist_name || '' } : null
    },
    async () => {
        const { data } = await axios.get('https://api.waifu.im/search', {
            params: { included_tags: 'waifu' },
            timeout: 15000
        })
        const item = data?.images?.[0]
        return item?.url ? { url: item.url, artist: item.artist?.name || '' } : null
    }
]

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let info = null
        for (const ambil of SUMBER) {
            try { info = await ambil(); if (info?.url) break } catch {}
        }
        if (!info?.url) throw new Error('Sumber gambar waifu sedang tidak merespons.')
        const res = await axios.get(info.url, { responseType: 'arraybuffer', timeout: 25000 })
        const caption = info.artist ? `✨ *Waifu*\n🎨 Artist: ${info.artist}` : '✨ *Waifu*'
        await msg.client.message.send(msg.from, {
            type: 'image',
            media: Buffer.from(res.data),
            mimetype: 'image/jpeg',
            caption
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('waifu', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'waifu', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['waifu'],
        Alias: ['waifupic'],
        Category: ['random'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕨𝕒𝕚𝕗𝕦', '', '❓ Mengirim 1 Foto Anime Waifu Acak.'],
        proses: ['⏳ Sedang Mengambil Gambar Waifu, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
