import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api.qrserver.com/v1/create-qr-code/'

async function ambilIsi(msg) {
    const isi = (msg.args ?? []).join(' ').trim()
    if (isi) return isi
    if (!msg.quoted) return ''
    const buf = await msg.download?.()
    if (!buf?.length) return ''
    const { catbox } = await import('@itsliaaa/starforge')
    return (await catbox(Buffer.from(buf))) || ''
}

async function buatQr(isi) {
    const r = await axios.get(API, {
        params: { size: '512x512', data: isi },
        responseType: 'arraybuffer',
        timeout: 30000
    })
    const qr = Buffer.from(r.data)
    if (!qr.length) throw new Error('QR kosong')
    return qr
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const isi = await ambilIsi(msg)
        if (!isi) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const qr = await buatQr(isi)
        await msg.client.message.send(msg.from, {
            type: 'image',
            media: qr,
            mimetype: 'image/png',
            caption: `🔳 QR Untuk: ${isi.slice(0, 80)}`
        }, msg.opsiReply ? msg.opsiReply() : {})
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('toqr', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'toqr', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['toqr'],
        Alias: ['qrcode', 'qr'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕥𝕠𝕢𝕣', '', '❓ Membuat Kode QR Dari Teks Atau Gambar Yang Di-Reply.', '❓ Contoh: ⌘ Toqr Teks Apa Saja'],
        proses: ['⏳ Sedang Membuat Kode QR, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}