import '../../lib/function/ffmpeg-setup.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getStickerDefaults } from '../../lib/function/sticker.js'
import { fetchBin } from '../../lib/function/fetchbin.js'

const MAX_TEKS = 80
const MODE_VIDEO = ['vid', 'video', 'mp4']
const API = 'https://api-cloud.my.id/maker/bratvideo'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

function pisahMode(args) {
    let sisa = (args ?? []).map((a) => String(a)).filter((a) => a !== '')
    let mode = 'sticker'
    if (MODE_VIDEO.includes(String(sisa[0] ?? '').toLowerCase())) {
        mode = 'video'
        sisa = sisa.slice(1)
    }
    return { mode, sisa }
}

async function ambilBratVid(teks) {
    const url = `${API}?text=${encodeURIComponent(teks)}&format=mp4&emoji=google&speed=700&raw=1&apikey=${API_KEY}`
    const buf = await fetchBin(url)
    if (!buf?.length) throw new Error('API bratvideo mengembalikan buffer kosong')
    return buf
}

async function buatStiker(mp4) {
    const defaults = getStickerDefaults()
    const { Sticker, StickerTypes } = await import('wa-sticker-formatter')
    const sticker = new Sticker(Buffer.from(mp4), {
        pack: defaults.packname,
        author: defaults.author,
        type: StickerTypes.FULL,
        quality: 80
    })
    return sticker.toBuffer()
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const { mode, sisa } = pisahMode(msg.args)
        let teks = sisa.join(' ').trim()
        if (!teks && msg.quoted?.text) teks = String(msg.quoted.text).trim()
        if (!teks) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }
        if (teks.length > MAX_TEKS) teks = teks.slice(0, MAX_TEKS)

        const mp4 = await ambilBratVid(teks)
        if (mode === 'sticker') {
            const buf = await buatStiker(mp4)
            if (!buf?.length) throw new Error('konversi stiker kosong')
            await msg.client.message.send(msg.from, { type: 'sticker', media: buf }, msg.opsiReply())
        } else {
            await msg.client.message.send(msg.from, {
                type: 'video',
                media: Buffer.from(mp4),
                mimetype: 'video/mp4',
                gifPlayback: true,
                caption: `🎬 ${teks}`
            }, msg.opsiReply())
        }

        if (debugAktif()) logError('[bratvid]', JSON.stringify({ jid: msg.from, mode, chars: teks.length }))
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('bratvid', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'bratvid', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['bratvid'],
        Alias: ['bratvideo', 'bratv'],
        Category: ['canvas'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕓𝕣𝕒𝕥𝕧𝕚𝕕',
            '',
            '❓ Gunakan <prefix>bratvid <teks> Untuk Membuat Stiker Animasi Brat',
            '🎬 Tambahkan Kata vid Untuk Mendapatkan Video MP4',
            '💬 Bisa Juga Reply Teks Lalu Kirim <prefix>bratvid'
        ],
        proses: ['⏳ Sedang Membuat Stiker Animasi Brat, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
