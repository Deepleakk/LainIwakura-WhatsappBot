import axios from 'axios'
import { getQuotedOrDirectImage } from '../../lib/handler/makerassets.js'
import { jalankanMedia } from '../../lib/function/media-worker-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const DEFAULT_AVATAR_URL = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/6b71d84a580f385bd7ee36402df5341ead4770a0/Image/artworks-gWLRE6HyPH3DgVMG-ZFFxtg-t500x500.jpg'

function ambilTeksQuote(msg) {
    return msg.event.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ??
        msg.event.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text ??
        ''
}

async function avatarCadangan() {
    const res = await axios.get(DEFAULT_AVATAR_URL, { responseType: 'arraybuffer' })
    return Buffer.from(res.data)
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const quotedText = ambilTeksQuote(msg)
        const raw = msg.args.join(' ').trim() || quotedText
        if (!raw) return msg.reply(helper.help.join('\n'))

        const [usernamePart, chatTextPart] = raw.split('|').map((v) => v?.trim())
        const username = usernamePart || 'Someone'
        const chatText = chatTextPart || quotedText || usernamePart || '...'

        const avatarBuffer = await getQuotedOrDirectImage(msg.client, msg.event)
        const finalAvatar = avatarBuffer || await avatarCadangan()

        const buffer = await jalankanMedia('maker.ttqc', { username, chatText, avatarBuffer: finalAvatar }, { timeoutMs: 120_000 })
        const uploaded = await msg.client.message.upload(buffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png'
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('ttqc', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'ttqc', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ttqc'],
        Alias: ['tiktokquote'],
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
            '⌘ 𝕥𝕥𝕢𝕔',
            '',
            '❓ Gunakan ;;ttqc Username | Teks Chat Untuk Membuat Kutipan Gaya Chat TikTok',
            '💬 Bisa Juga Reply Pesan Lalu Kirim ;;ttqc Username'
        ],
        proses: ['⏳ Sedang Membuat Kutipan, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}