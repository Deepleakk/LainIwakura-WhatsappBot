import { resolveTargets } from '../../lib/handler/gctarget.js'
import { getGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'
import { addMuted, listMuted, isBungkamAll } from '../../lib/handler/mutelist.js'
import { cleanId } from '../../lib/handler/lid-cache.js'
import { isBotItself } from '../../lib/handler/botself.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const g = getGroup(msg.from)
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('grup belum ke-fetch, coba lagi bentar')
        }

        const targets = await resolveTargets(msg)
        if (!targets?.length) {
            const list = listMuted(msg.from)
            const lines = list.slice(0, 30).map((e) => `  — @${cleanId(e.lid)}`)
            await msg.react('❓').catch(() => {})
            return msg.reply(
                `🔇 dibungkam ${list.length} orang${isBungkamAll(msg.from) ? ' · bungkam-all AKTIF' : ''}\n` +
                (list.length ? `${lines.join('\n')}\n` : '') +
                `pakai: \`${msg.prefix}mute <reply|tag|nomor>\` · \`${msg.prefix}unmute <…>\` · \`unmute all\``
            )
        }

        const lid = cleanId(targets[0])
        if (!lid) {
            await msg.react('❌').catch(() => {})
            return msg.reply('target Tidak Terbaca · pakai reply/tag/nomor')
        }
        if (isBotItself(msg.client, lid, targets[0])) {
            await msg.react('⛔').catch(() => {})
            return msg.reply('bot Tidak Bisa dibungkam')
        }

        const r = addMuted(msg.from, lid, { by: msg.senderLid || msg.senderBare })
        await msg.react(r.ok ? '🔇' : 'ℹ️').catch(() => {})
        return msg.reply(r.ok
            ? `🔇 *MUTE* @${lid} — mulai sekarang tiap pesannya di grup ini dihapus pake dmsg (senyap).\nTotal dibungkam: *${r.total}*`
            : `ℹ️ @${lid} ${r.reason} (total ${r.total}).`)
    } catch (err) {
        if (debugAktif()) logError('mute', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'mute', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['mute'],
        Alias: ['bungkamorang'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        BotAdmin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 mute',
            '',
            '\u2753 Gunakan ;;mute Untuk Membungkam Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
