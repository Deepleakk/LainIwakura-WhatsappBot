
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { getGroupParticipants } from '../../lib/handler/groupfetch.js'
import { cleanId, isLidJid, lidToNumber, findByLid, findByNumber } from '../../lib/handler/lid-cache.js'
import { pesertaUntukTag } from '../../lib/function/mention.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const client = msg.client
        const pesan = String(msg.text ?? '').trim() || 'Panggilan untuk semua anggota grup!'

        const parts = await withRetry(() => getGroupParticipants(client, msg.from), {
            delayMs: 1200, label: 'tagall metadata'
        })
        if (!parts || !parts.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('gagal ambil daftar anggota grup')
        }

        const daftarTag = pesertaUntukTag(parts)
        const resolvedTargets = daftarTag.map((t) => ({
            targetJid: t.jid,
            userLid: t.lid || t.pn,
            userNumber: t.pn || t.lid,
            userName: t.nama
        }))

        if (!resolvedTargets.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Tidak Ada anggota yang valid buat di-tag')
        }

        const recipients = Array.from(new Set(resolvedTargets.map(t => t.targetJid)))

        await client.sbpr(msg.from, async (userJid) => {
            const t = resolvedTargets.find(x => x.targetJid === userJid || x.userLid === cleanId(userJid)) || resolvedTargets[0]
            
            const mentionJid = t.targetJid
            const contentText = `TAGALL! @${cleanId(mentionJid)}\n${pesan}`

            return {
                extendedTextMessage: {
                    text: contentText,
                    contextInfo: {
                        mentionedJid: [mentionJid]
                    }
                }
            }
        }, {
            recipients,
            decoy: `📢 Panggilan Grup: ${pesan}`
        })

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('tagall', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tagall', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['tagall'],
        Alias: ['everyone', 'mentionall'],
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
            '\u2318 tagall',
            '',
            '\u2753 Gunakan ;;tagall <pesan> Untuk Menandai Semua Member'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
