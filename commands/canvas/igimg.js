import { getQuotedOrDirectImage } from '../../lib/handler/makerassets.js'
import { jalankanMedia } from '../../lib/function/media-worker-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = msg.args.join(' ').trim()
        const [nama, username] = text.split('|').map((v) => v?.trim())

        if (!nama || !username) return msg.reply(helper.help.join('\n'))

        const photoBuffer = await getQuotedOrDirectImage(msg.client, msg.event)
        if (!photoBuffer) return msg.reply(helper.tanpaFoto.join('\n'))

        const imgBuffer = await jalankanMedia('maker.igimg', { photoBuffer, ppBuffer: photoBuffer, nama, username }, { timeoutMs: 60_000 })
        const uploaded = await msg.client.message.upload(imgBuffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png',
                caption: `— *IG STORY FRAME* —\n\n✎ *Nama:* ${nama}\n✎ *Username:* ${username}`
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('igimg', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'igimg', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['igimg'],
        Alias: ['igframe'],
        Category: ['canvas'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕚𝕘𝕚𝕞𝕘', '', '❓ Membuat Bingkai Cerita Instagram.', '❓ Format: Nama | @username'],
        tanpaFoto: ['⚠️ Foto Tidak Ditemukan!', 'Reply Atau Kirim Foto Terlebih Dahulu.'],
        proses: ['⏳ Sedang Membuat Bingkai, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}