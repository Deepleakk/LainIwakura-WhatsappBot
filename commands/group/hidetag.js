import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { getGroupParticipants } from '../../lib/handler/groupfetch.js'
import { pesertaUntukTag, jidsMention } from '../../lib/function/mention.js'

function detectKind(rawType, mimeType = '') {
    const base = (rawType || '').replace(/Message$/, '')
    if (base === 'image') return 'image'
    if (base === 'video') return 'video'
    if (base === 'audio') return 'audio'
    if (base === 'sticker') return 'sticker'
    if (base === 'document') return 'document'
    if (mimeType === 'image/webp') return 'sticker'
    if (mimeType.startsWith('image/')) return 'image'
    if (mimeType.startsWith('video/')) return 'video'
    if (mimeType.startsWith('audio/')) return 'audio'
    return null
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const parts = await withRetry(() => getGroupParticipants(msg.client, msg.from), {
            delayMs: 1200, label: 'hidetag metadata'
        })
        const jids = jidsMention(pesertaUntukTag(parts))
        if (!jids.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('gagal ambil daftar anggota grup')
        }

        const opts = { quote: msg.key, mentions: jids }
        const caption = msg.args.join(' ').trim()

        if (msg.quoted) {
            const q = msg.quoted
            const rawMsg = q.message?.[q.type] || {}
            const mimeType = rawMsg.mimetype || rawMsg.mimeType || ''
            const kind = detectKind(q.type, mimeType)

            if (kind && kind !== 'document') {
                const buffer = await withRetry(() => q.download(), {
                    delayMs: 1500,
                    label: 'hidetag download'
                })
                if (!buffer?.length || buffer.length < 10) throw new Error('Buffer media kosong')

                let content
                if (kind === 'sticker') {
                    content = { type: 'sticker', media: buffer }
                } else if (kind === 'image') {
                    content = { type: 'image', media: buffer, mimetype: mimeType || 'image/jpeg', caption: caption || rawMsg.caption || '' }
                } else if (kind === 'video') {
                    content = { type: 'video', media: buffer, mimetype: mimeType || 'video/mp4', caption: caption || rawMsg.caption || '' }
                } else if (kind === 'audio') {
                    content = { type: 'audio', media: buffer, mimetype: mimeType || 'audio/ogg; codecs=opus', ptt: /ogg|opus/i.test(mimeType) }
                }

                await withRetry(() => msg.client.message.send(msg.from, content, opts), {
                    delayMs: 1500,
                    label: 'hidetag send media'
                })
                await msg.react('✅').catch(() => {})
                return
            }

            const text = caption || rawMsg.text || rawMsg.caption || rawMsg.conversation || q.text || ''
            await withRetry(() => msg.client.message.send(msg.from, text || '\u200e', opts), {
                delayMs: 1500,
                label: 'hidetag send text'
            })
        } else {
            await withRetry(() => msg.client.message.send(msg.from, caption || '\u200e', opts), {
                delayMs: 1500,
                label: 'hidetag send text'
            })
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('hidetag', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'hidetag', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['hidetag'],
        Alias: ['ht', 'tagall-hidden'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 hidetag',
            '',
            '\u2753 Gunakan ;;hidetag Untuk Menandai Semua Member Tersembunyi'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
