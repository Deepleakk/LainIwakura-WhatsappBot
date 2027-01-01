import { getQuotedOrDirectImage } from '../../lib/handler/makerassets.js'
import { jalankanMedia } from '../../lib/function/media-worker-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = msg.args.join(' ').trim()
        const [nama, anggota] = text.split('|').map((v) => v?.trim())

        if (!nama || !anggota) return msg.reply(helper.help.join('\n'))

        const ppBuffer = await getQuotedOrDirectImage(msg.client, msg.event)
        if (!ppBuffer) return msg.reply(helper.tanpaFoto.join('\n'))

        const imgBuffer = await jalankanMedia('maker.fakegcios', { ppBuffer, nama, anggota }, { timeoutMs: 60_000 })
        const uploaded = await msg.client.message.upload(imgBuffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png',
                caption: `— *FAKE GC IOS* —\n\n✎ *Grup:* ${nama}\n✎ *Anggota:* ${anggota}`
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('fakegcios', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'fakegcios', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['fakegc'],
        Alias: ['fakegrup'],
        Category: ['canvas'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕗𝕒𝕜𝕖𝕘𝕔', '', '❓ Membuat Tangkapan Layar Grup WhatsApp Palsu.', '❓ Format: Nama Grup | Jumlah Anggota'],
        tanpaFoto: ['⚠️ Foto Grup Tidak Ditemukan!', 'Reply Atau Kirim Foto Terlebih Dahulu.'],
        proses: ['⏳ Sedang Membuat Kartu, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}