import { getQuotedOrDirectImage } from '../../lib/handler/makerassets.js'
import { jalankanMedia } from '../../lib/function/media-worker-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

function currentTimeLabel() {
    const d = new Date()
    const hh = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' }).format(d)
    const mm = new Intl.DateTimeFormat('id-ID', { minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(d)
    return `${hh}.${mm.padStart(2, '0')}`
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = msg.args.join(' ').trim()
        const [namaAtas, namaBawah, waktu] = text.split('|').map((v) => v?.trim())

        if (!namaAtas) return msg.reply(helper.help.join('\n'))

        const photoBuffer = await getQuotedOrDirectImage(msg.client, msg.event)

        const buffer = await jalankanMedia('maker.iqcimg', {
            namaAtas,
            namaBawah: namaBawah || namaAtas,
            waktu: waktu || currentTimeLabel(),
            photoBuffer
        }, { timeoutMs: 60_000 })
        const uploaded = await msg.client.message.upload(buffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png',
                caption: `— *KONTAK TERSIMPAN* —\n\n✎ *Nama:* ${namaAtas}`
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('iqcimg', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'iqcimg', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['fakekontak'],
        Alias: ['savedcontact'],
        Category: ['canvas'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕗𝕒𝕜𝕖𝕜𝕠𝕟𝕥𝕒𝕜', '', '❓ Membuat Tangkapan Layar Kontak Tersimpan Palsu.', '❓ Format: Nama | Nama Bawah | Jam', '❓ Foto Profil Opsional, Bisa Reply Foto.'],
        proses: ['⏳ Sedang Membuat Kartu, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}