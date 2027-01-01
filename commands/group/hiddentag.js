import { balasError, debugAktif, logError, logWarn } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { getGroupParticipants } from '../../lib/handler/groupfetch.js'
import { pesertaUntukTag, jidsMention } from '../../lib/function/mention.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const parts = await withRetry(() => getGroupParticipants(msg.client, msg.from), {
            delayMs: 1200, label: 'hiddentag metadata'
        })
        const jids = jidsMention(pesertaUntukTag(parts))
        if (!jids.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('gagal ambil daftar anggota grup')
        }

        try {
            await withRetry(() => msg.client.message.send(msg.from, {
                albumMessage: { expectedImageCount: 0, expectedVideoCount: 0 }
            }, { quote: msg.key, mentions: jids }), {
                delayMs: 1500, label: 'hiddentag album'
            })
            logError('[hiddentag]', JSON.stringify({ jid: msg.from, metode: 'album', mention: jids.length }))
            await msg.react('✅').catch(() => {})
            return
        } catch (errAlbum) {
            logWarn('hiddentag', `album gagal, fallback teks+dmsg: ${String(errAlbum?.message ?? errAlbum).slice(0, 160)}`)
        }

        const sent = await withRetry(() =>
            msg.client.message.send(msg.from, '\u200e', { quote: msg.key, mentions: jids }), {
            delayMs: 1500, label: 'hiddentag send'
        })
        const sentId = String(sent?.key?.id ?? sent?.id ?? '').trim()
        if (!sentId) throw new Error('id pesan hidetag ga kebaca dari hasil send')

        const me = msg.client.auth?.credentials?.meJid ?? msg.client.auth?.credentials?.meLid ?? ''
        await msg.client.dmsg(msg.from, {
            target: sentId,
            asJid: me || undefined,
            fromMe: true
        })

        logError('[hiddentag]', JSON.stringify({ jid: msg.from, target: sentId, mention: jids.length }))
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('hiddentag', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'hiddentag', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['hiddentag'],
        Alias: ['hdt', 'htkosong'],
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
            '\u2318 hiddentag',
            '',
            '\u2753 Gunakan ;;hiddentag Untuk Menandai Semua Member Tanpa Terlihat'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
