import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api.siputzx.my.id/api/r/blue-archive'

async function ambilGambar() {
    const r = await axios.get(API, { responseType: 'arraybuffer', timeout: 30000 })
    const buf = Buffer.from(r.data)
    if (!buf.length) throw new Error('gambar kosong dari API')
    return buf
}

function buatKonten(buf, up, prefix) {
    return {
        interactiveMessage: {
            header: {
                hasMediaAttachment: true,
                imageMessage: {
                    url: up.url,
                    directPath: up.directPath,
                    mediaKey: up.mediaKey,
                    fileSha256: up.fileSha256,
                    fileEncSha256: up.fileEncSha256,
                    fileLength: buf.length,
                    mediaKeyTimestamp: up.mediaKeyTimestamp,
                    mimetype: 'image/jpeg'
                }
            },
            body: { text: '🎲 *Blue Archive Random*' },
            footer: { text: 'Ketuk Tombol Untuk Mencari Lagi' },
            nativeFlowMessage: {
                messageVersion: 1,
                buttons: [
                    { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'Cari Lagi 🎲', id: `${prefix}bluearchive` }) }
                ]
            }
        }
    }
}

async function run(msg, helper) {
    await msg.react('🎲').catch(() => {})
    try {
        const buf = await ambilGambar()
        const up = await msg.client.message.upload?.(buf, { type: 'image', mimetype: 'image/jpeg' })
        if (!up?.url) throw new Error('upload gambar ke server WA gagal')

        await msg.client.message.send(msg.from, buatKonten(buf, up, msg.prefix), msg.opsiReply ? msg.opsiReply() : {})
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('bluearchive', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'bluearchive', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['bluearchive'],
        Alias: ['ba', 'bluear'],
        Category: ['random'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕓𝕝𝕦𝕖𝕒𝕣𝕔𝕙𝕚𝕧𝕖',
            '',
            '❓ Gunakan ;;bluearchive Untuk Mengambil Gambar Blue Archive Acak'
        ],
        proses: ['⏳ Sedang Mengambil Gambar, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}