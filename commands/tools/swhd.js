import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { normalisasiVideo } from '../../lib/function/convert-media.js'

function resolveTargetMedia(target) {
    if (!target) return { raw: {}, mime: '', kind: null }
    const m = target.message || {}
    const doc = m.documentMessage || m.documentWithCaptionMessage?.message?.documentMessage
    const img = m.imageMessage
    const vid = m.videoMessage
    const aud = m.audioMessage
    const stk = m.stickerMessage

    const raw = img || vid || aud || doc || stk || m[target.type] || {}
    let mime = raw.mimetype || raw.mimeType || ''

    let kind = null
    if (img) kind = 'image'
    else if (vid) kind = 'video'
    else if (aud) kind = 'audio'
    else if (stk) kind = 'sticker'
    else if (doc) {
        if (mime.startsWith('image/')) kind = (mime === 'image/webp') ? 'sticker' : 'image'
        else if (mime.startsWith('video/')) kind = 'video'
        else if (mime.startsWith('audio/')) kind = 'audio'
    } else if (mime.startsWith('image/')) kind = (mime === 'image/webp') ? 'sticker' : 'image'
    else if (mime.startsWith('video/')) kind = 'video'
    else if (mime.startsWith('audio/')) kind = 'audio'

    if (!kind && raw.fileName) {
        const ext = String(raw.fileName).split('.').pop()?.toLowerCase()
        if (['mp4', 'mkv', 'avi', 'mov', 'webm'].includes(ext)) {
            kind = 'video'
            if (!mime) mime = 'video/mp4'
        } else if (['jpg', 'jpeg', 'png'].includes(ext)) {
            kind = 'image'
            if (!mime) mime = 'image/jpeg'
        } else if (ext === 'webp') {
            kind = 'sticker'
            if (!mime) mime = 'image/webp'
        } else if (['mp3', 'wav', 'ogg', 'm4a', 'opus'].includes(ext)) {
            kind = 'audio'
            if (!mime) mime = 'audio/ogg'
        }
    }

    return { raw, mime, kind }
}

function buatKonten(kind, buffer, mime, caption) {
    if (kind === 'video') return { type: 'video', media: buffer, mimetype: mime || 'video/mp4', caption }
    if (kind === 'image') return { type: 'image', media: buffer, mimetype: mime || 'image/jpeg', caption }
    if (kind === 'sticker') return { type: 'sticker', media: buffer }
    if (kind === 'audio') return { type: 'audio', media: buffer, mimetype: mime || 'audio/ogg', ptt: /ogg|opus/i.test(mime) }
    throw new Error(`Tipe media tidak didukung: ${mime}`)
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const target = msg.quoted || msg
        const { raw, mime, kind } = resolveTargetMedia(target)
        const caption = msg.args.join(' ').trim() || raw.caption || ''

        if (!kind) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const buffer = await withRetry(() => target.download(), {
            delayMs: 1500,
            label: 'swhd download'
        })
        if (!buffer?.length || buffer.length < 10) {
            throw new Error('Buffer media kosong atau gagal di-download.')
        }

        let mediaSiap = buffer
        if (kind === 'video') {
            try {
                const normal = await normalisasiVideo(buffer)
                if (normal?.buffer?.length) mediaSiap = normal.buffer
            } catch (err) {
                if (debugAktif()) logError('swhd normalisasi', err)
            }
        }

        const content = buatKonten(kind, mediaSiap, mime, caption)
        await withRetry(() => msg.client.message.send(msg.from, content, msg.opsiReply()), {
            delayMs: 1500,
            label: 'swhd send media'
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('swhd', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'swhd', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['swhd'],
        Alias: [],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕤𝕨𝕙𝕕', '', '❓ Mengirim Ulang Media Yang Di-Reply Dalam Kualitas Asli.', '❓ Reply Foto, Video, Audio, Atau Stiker Lalu Kirim Command Ini.'],
        proses: ['⏳ Sedang Mengunduh Media, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}