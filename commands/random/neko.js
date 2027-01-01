import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const SUMBER = [
    async () => {
        const { data } = await axios.get('https://nekos.best/api/v2/neko', { timeout: 15000 })
        const item = data?.results?.[0]
        return item?.url ? { url: item.url, artist: item.artist_name || '' } : null
    },
    async () => {
        const { data } = await axios.get('https://nekos.life/api/v2/img/neko', { timeout: 15000 })
        return data?.url ? { url: data.url, artist: '' } : null
    }
]

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let info = null
        for (const ambil of SUMBER) {
            try { info = await ambil(); if (info?.url) break } catch {}
        }
        if (!info?.url) throw new Error('Sumber gambar neko sedang tidak merespons.')
        const res = await axios.get(info.url, { responseType: 'arraybuffer', timeout: 25000 })
        const caption = info.artist ? `🐱 *Neko*\n🎨 Artist: ${info.artist}` : '🐱 *Neko*'
        await msg.client.message.send(msg.from, {
            type: 'image',
            media: Buffer.from(res.data),
            mimetype: 'image/jpeg',
            caption
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('neko', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'neko', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['neko'],
        Alias: ['nekopic'],
        Category: ['random'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕟𝕖𝕜𝕠', '', '❓ Mengirim 1 Foto Anime Neko Acak.'],
        proses: ['⏳ Sedang Mengambil Gambar Neko, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
