import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { jalankanMedia } from '../../lib/function/media-worker-pool.js'

export {
    createFakeChatCanvas,
    renderFakeChat,
    __emojiRegex,
    __emojiFontOk,
    __renderEmojiPng,
    __segmentPlan
} from '../../lib/media/pure/canvasfakechat.js'

function limitWords(text, max = 15) {
    const words = text.trim().split(/\s+/)
    return words.length <= max ? text : words.slice(0, max).join(' ') + '...'
}

function waktuSekarang() {
    const now = new Date(Date.now() + 7 * 3600 * 1000)
    const h = now.getUTCHours()
    const min = now.getUTCMinutes().toString().padStart(2, '0')
    const ampm = h >= 12 ? 'pm' : 'am'
    const hour = (h % 12 || 12).toString()
    return `${hour}:${min} ${ampm}`
}

function parseInput(inputText) {
    const parts = inputText.split('|').map((p) => p.trim())
    const name = parts[0] || ''
    let chatText = parts[1] || ''
    let customTime = null
    let unreadCount = 0

    if (parts.length === 3) {
        if (isNaN(parts[2])) customTime = parts[2]
        else unreadCount = parseInt(parts[2]) || 0
    } else if (parts.length >= 4) {
        customTime = parts[2]
        unreadCount = parseInt(parts[3]) || 0
    }

    return { name, chatText, customTime, unreadCount }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const quoted = msg.event.message?.extendedTextMessage?.contextInfo?.quotedMessage
        const inputText = msg.args.join(' ').trim()
        const { name, customTime, unreadCount, chatText: teksAwal } = parseInput(inputText)
        let chatText = teksAwal

        if (!chatText && quoted) {
            chatText = (quoted.extendedTextMessage?.text ?? quoted.conversation ?? '').trim()
        }

        if (!name || !chatText) return msg.reply(helper.help.join('\n'))

        chatText = limitWords(chatText, 15)
        const jam = customTime || waktuSekarang()

        const q = msg.quoted
        if (!q || q.type !== 'imageMessage') {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.tanpaFoto.join('\n'))
        }

        let ppBuffer = null
        try {
            const bi = Buffer.from(await q.download())
            if (bi?.length) ppBuffer = bi
        } catch (err) {
            await msg.react('❌').catch(() => {})
            return msg.reply(debugAktif() ? balasError(msg, 'canvasfakechat', err) : helper.gagalFoto.join('\n'))
        }
        if (!ppBuffer) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.fotoKosong.join('\n'))
        }

        const buf = await jalankanMedia('maker.canvasfakechat',
            { name, text: chatText, ppBuffer, timeStr: jam, unreadCount }, { timeoutMs: 60_000 })
        const uploaded = await msg.client.message.upload(buf, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png'
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('canvasfakechat', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'canvasfakechat', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['canvasfakechat'],
        Alias: ['fakechat', 'fc'],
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
            '⌘ 𝕔𝕒𝕟𝕧𝕒𝕤𝕗𝕒𝕜𝕖𝕔𝕙𝕒𝕥',
            '',
            '❓ Gunakan ;;fakechat Nama | Teks | Jam | Unread Untuk Membuat Tangkapan Layar Chat WhatsApp Palsu',
            '🖼️ Reply Foto Terlebih Dahulu Untuk Foto Profil',
            '📝 Teks Maksimal 15 Kata'
        ],
        tanpaFoto: ['⚠️ Foto Tidak Ditemukan!', 'Reply FOTO-nya Terlebih Dahulu, Fotonya Dipakai Jadi Foto Profil.'],
        gagalFoto: ['⚠️ Foto Gagal Diunduh!', 'Silakan Kirim Ulang Fotonya.'],
        fotoKosong: ['⚠️ Gambar Kosong Atau Tidak Terbaca!'],
        proses: ['⏳ Sedang Membuat Tangkapan Layar, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}