import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getStickerDefaults } from '../../lib/function/sticker.js'
import { fetchBin } from '../../lib/function/fetchbin.js'

const MAX_TEKS = 250
const MODE_IMG = ['img', 'image', 'png', 'gambar']
const API = 'https://api-cloud.my.id/maker/brat'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

function pisahMode(args) {
    let sisa = (args ?? []).map((a) => String(a)).filter((a) => a !== '')
    let mode = 'sticker'
    if (MODE_IMG.includes(String(sisa[0] ?? '').toLowerCase())) {
        mode = 'image'
        sisa = sisa.slice(1)
    }
    return { mode, sisa }
}

async function ambilBrat(teks) {
    const url = `${API}?text=${encodeURIComponent(teks)}&emoji=google&lower=1&raw=1&apikey=${API_KEY}`
    const buf = await fetchBin(url)
    if (!buf?.length) throw new Error('API brat mengembalikan buffer kosong')
    return buf
}

async function buatStiker(png) {
    const defaults = getStickerDefaults()
    const { Sticker, StickerTypes } = await import('wa-sticker-formatter')
    const sticker = new Sticker(Buffer.from(png), {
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

        const png = await ambilBrat(teks)
        if (mode === 'image') {
            await msg.client.message.send(msg.from, {
                type: 'image',
                media: png,
                mimetype: 'image/png',
                caption: `🖼️ ${teks}`
            }, msg.opsiReply())
        } else {
            const buf = await buatStiker(png)
            if (!buf?.length) throw new Error('konversi stiker kosong')
            await msg.client.message.send(msg.from, { type: 'sticker', media: buf }, msg.opsiReply())
        }

        if (debugAktif()) logError('[brat]', JSON.stringify({ jid: msg.from, mode, chars: teks.length }))
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('brat', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'brat', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['brat'],
        Alias: ['bratimg', 'bratsticker', 'bratstiker'],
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
            '⌘ 𝕓𝕣𝕒𝕥',
            '',
            '❓ Gunakan <prefix>brat <teks> Untuk Membuat Stiker Gaya Brat',
            '🖼️ Tambahkan Kata img Untuk Mendapatkan PNG',
            '💬 Bisa Juga Reply Teks Lalu Kirim <prefix>brat'
        ],
        proses: ['⏳ Sedang Membuat Stiker Brat, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
