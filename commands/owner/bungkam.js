import { getGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'
import { setBungkamAll, listMuted } from '../../lib/handler/mutelist.js'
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
        const arg = String(msg.args?.[0] ?? '').toLowerCase()

        if (arg === 'on' || arg === 'off') {
            const on = arg === 'on'
            setBungkamAll(msg.from, on)
            await msg.react(on ? '🔇' : '🔊').catch(() => {})
            return msg.reply(on
                ? `🔇 bungkam-all on · semua pesan di grup ini dihapus senyap, termasuk admin\nkecuali owner (${msg.senderLid || msg.senderBare})`
                : `🔊 bungkam-all off · Pesan Orang Tidak Dihapus Lagi\nmasih ada ${listMuted(msg.from).length} orang dibungkam lewat \`${msg.prefix}mute\``)
        }

        const size = g.Size || '-'
        await msg.reply(
            `🔇 bungkam-all ${g.BungkamAll ? 'on' : 'off'} · ${size} anggota\n` +
            (g.BungkamAll ? 'semua pesan dihapus senyap, kecuali owner\n' : '') +
            `dibungkam per-orang lewat \`${msg.prefix}mute\`: ${listMuted(msg.from).length} orang\n` +
            `pakai: \`${msg.prefix}bungkam on\` · \`${msg.prefix}bungkam off\``
        )
    } catch (err) {
        if (debugAktif()) logError('bungkam', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'bungkam', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['bungkam'],
        Alias: ['bungkamall'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 bungkam',
            '',
            '❓ Membungkam Bot',
            '📌 Contoh: <prefix>bungkam on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
