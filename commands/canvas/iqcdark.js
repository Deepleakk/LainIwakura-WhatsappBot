import { getQuotedOrDirectImage } from '../../lib/handler/makerassets.js'
import { jalankanMedia } from '../../lib/function/media-worker-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

function currentTimeLabel() {
    const d = new Date()
    const hh = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' }).format(d)
    const mm = new Intl.DateTimeFormat('id-ID', { minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(d)
    return `${hh}.${mm.padStart(2, '0')}`
}

function ambilTeksQuote(msg) {
    return msg.event.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ??
        msg.event.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text ??
        ''
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const raw = msg.args.join(' ').trim() || ambilTeksQuote(msg)
        const imgBuffer = await getQuotedOrDirectImage(msg.client, msg.event)
        if (!raw && !imgBuffer) return msg.reply(helper.help.join('\n'))

        const [text, time] = raw.split('|').map((v) => v?.trim())
        const buffer = await jalankanMedia('maker.iqcdark', {
            text: imgBuffer ? undefined : (text || raw),
            time: time || currentTimeLabel(),
            imgBuffer,
            caption: imgBuffer ? (text || raw || '') : ''
        }, { timeoutMs: 60_000 })
        const uploaded = await msg.client.message.upload(buffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png'
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('iqcdark', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'iqcdark', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['iqcdark'],
        Alias: ['iqcgelap'],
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
            '⌘ 𝕚𝕢𝕔𝕕𝕒𝕣𝕜',
            '',
            '❓ Gunakan ;;iqcdark <teks> | <jam> Untuk Membuat Kutipan Gaya Chat iPhone Mode Gelap',
            '🖼️ Bisa Juga Reply Gambar Atau Pesan'
        ],
        proses: ['⏳ Sedang Membuat Kutipan, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}