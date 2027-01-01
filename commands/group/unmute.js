import { resolveTargets } from '../../lib/handler/gctarget.js'
import { getGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'
import { removeMuted, clearMuted, listMuted, isBungkamAll } from '../../lib/handler/mutelist.js'
import { cleanId } from '../../lib/handler/lid-cache.js'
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

        const args = [...(msg.args ?? [])]
        if (args.some((a) => /^all$/i.test(String(a)))) {
            const r = clearMuted(msg.from)
            await msg.react('✅').catch(() => {})
            return msg.reply(
                `🔊 *UNMUTE ALL* — ${r.dihapus} orang dibuka bungkamnya.` +
                (isBungkamAll(msg.from) ? `\n⚠️ *BUNGKAM-ALL* masih aktif (owner) — pakai \`${msg.prefix}bungkam off\` buat matiin.` : '')
            )
        }

        const targets = await resolveTargets(msg)
        if (!targets?.length) {
            const list = listMuted(msg.from)
            await msg.react('❓').catch(() => {})
            return msg.reply(
                `🔊 *UNMUTE*\n` +
                (list.length ? `Dibungkam (${list.length}):\n${list.slice(0, 30).map((e) => `  — @${cleanId(e.lid)}`).join('\n')}\n\n` : 'Ga ada yang dibungkam.\n\n') +
                `\`${msg.prefix}unmute <reply|tag|nomor>\`\n\`${msg.prefix}unmute all\``
            )
        }

        const lid = cleanId(targets[0])
        const r = removeMuted(msg.from, lid)
        await msg.react(r.ok ? '🔊' : 'ℹ️').catch(() => {})
        return msg.reply(r.ok
            ? `🔊 *UNMUTE* @${lid} — pesannya ga dihapus lagi.\nSisa dibungkam: *${r.total}*`
            : `ℹ️ @${lid} ${r.reason} (total ${r.total}).`)
    } catch (err) {
        if (debugAktif()) logError('unmute', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'unmute', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['unmute'],
        Alias: ['bukabungkam'],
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
            '\u2318 unmute',
            '',
            '\u2753 Gunakan ;;unmute Untuk Membuka Bungkaman Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
