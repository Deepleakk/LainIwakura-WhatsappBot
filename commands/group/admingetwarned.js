import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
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
            const v = arg === 'on'
            updateGroup(msg.from, { Admingetwarned: v })
            await msg.react('✅').catch(() => {})
            return msg.reply(
                `admingetwarned ${v ? 'on · admin kena warn/kick/anti-*' : 'off · admin bebas'}`
            )
        }

        await msg.reply(
            `admingetwarned ${g.Admingetwarned ? 'on · admin kena warn/kick/anti-*' : 'off · admin bebas'}\n` +
            `pakai: \`${msg.prefix}admingetwarned on\` atau \`off\``
        )
    } catch (err) {
        if (debugAktif()) logError('admingetwarned', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'admingetwarned', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['admingetwarned'],
        Alias: ['adminwarn'],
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
            '\u2318 admingetwarned',
            '',
            '\u2753 Gunakan ;;admingetwarned Untuk Melihat Daftar Peringatan Admin'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
