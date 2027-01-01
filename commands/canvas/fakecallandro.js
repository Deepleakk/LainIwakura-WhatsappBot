import { getQuotedOrDirectImage } from '../../lib/handler/makerassets.js'
import { jalankanMedia } from '../../lib/function/media-worker-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = msg.args.join(' ').trim()
        const [nama, durasi] = text.split('|').map((v) => v?.trim())

        if (!nama || !durasi) return msg.reply(helper.help.join('\n'))

        const ppBuffer = await getQuotedOrDirectImage(msg.client, msg.event)
        if (!ppBuffer) return msg.reply(helper.tanpaFoto.join('\n'))

        const imgBuffer = await jalankanMedia('maker.fakecallandro', { ppBuffer, nama, durasi }, { timeoutMs: 60_000 })
        const uploaded = await msg.client.message.upload(imgBuffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png',
                caption: `— *FAKE CALL* —\n\n✎ *Nama:* ${nama}\n✎ *Durasi:* ${durasi}`
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('fakecallandro', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'fakecallandro', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['fakecall2'],
        Alias: ['fakecal'],
        Category: ['canvas'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕗𝕒𝕜𝕖𝕔𝕒𝕝𝕝𝟚', '', '❓ Membuat Tangkapan Layar Panggilan Palsu Android.', '❓ Format: Nama | Durasi'],
        tanpaFoto: ['⚠️ Foto Profil Tidak Ditemukan!', 'Reply Atau Kirim Foto Terlebih Dahulu.'],
        proses: ['⏳ Sedang Membuat Kartu, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}