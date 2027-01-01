import { balasError, debugAktif, logError, logWarn } from '../../lib/handler/log.js'
import { cariSpotify, unduhSpotify } from '../../lib/function/spotify.js'

async function kirimPratinjau(msg, pilihan, proses = '') {
    const link = pilihan.url || pilihan.preview || ''
    try {
        const axios = (await import('axios')).default
        const thumb = pilihan.cover
            ? Buffer.from((await axios.get(pilihan.cover, { responseType: 'arraybuffer', timeout: 20000 })).data)
            : null
        await msg.client.message.send(msg.from, {
            type: 'text',
            text: [
                `🔗 ${link}`,
                `📜 *${pilihan.title}*`,
                `👤 ${pilihan.artist || '-'}`,
                `💿 ${pilihan.album || '-'}`,
                `⏱️ ${pilihan.duration || '-'}`,
                proses ? `\n${proses}` : ''
            ].filter(Boolean).join('\n'),
            linkPreview: {
                matchedText: link,
                previewType: 1,
                title: `${pilihan.title} — ${pilihan.artist || ''}`.trim(),
                description: [pilihan.album, pilihan.duration].filter(Boolean).join(' — ').slice(0, 300),
                ...(thumb?.length ? { thumbnail: { bytes: thumb, width: 600, height: 600 } } : {})
            }
        }, msg.opsiReply ? msg.opsiReply() : {})
    } catch (err) {
        logWarn?.('spotifyplay', `linkpreview gagal: ${err?.message ?? err}`)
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
        const hasil = await cariSpotify(q, { limit: 5 })
        if (!hasil.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${q}"`)
        }

        const pilihan = hasil[0]
        await kirimPratinjau(msg, pilihan, helper.proses.join('\n'))

        const h = await unduhSpotify(`${pilihan.title} ${pilihan.artist}`.trim())

        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: h.audio,
            mimetype: h.mimetype,
            ptt: false,
            fileName: `${h.judul}.mp3`
        }, msg.opsiReply ? msg.opsiReply() : {})

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('spotifyplay', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'spotifyplay', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['spotifyplay'],
        Alias: ['spotiplay', 'splay'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕤𝕡𝕠𝕥𝕚𝕗𝕪𝕡𝕝𝕒𝕪', '', '❓ Mencari Lalu Mengunduh Lagu Spotify Pertama Yang Cocok.'],
        kosong: ['⚠️ Lagu Tidak Ditemukan Untuk'],
        proses: ['⏳ Sedang Mengunduh Lagu Spotify, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}