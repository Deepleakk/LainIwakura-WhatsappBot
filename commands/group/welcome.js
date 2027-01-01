
import { getGroup, updateGroup, fetchGroupInfo, parseTemplate } from '../../lib/handler/groupfetch.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const g = getGroup(msg.from)
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Grup belum ke-fetch.')
        }
        const field = 'Welcome'
        const arg = (msg.args ?? [])[0]?.toLowerCase() ?? ''
        if (!['on', 'off'].includes(arg)) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`welcome ${g[field] ? 'on' : 'off'} · ${msg.prefix}welcome on|off`)
        }
        const on = arg === 'on'
        updateGroup(msg.from, { [field]: on })
        await msg.reply(`✅ Sistem *welcome* ${on ? 'ON 🎉' : 'OFF ⏸️'}`)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('welcome', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'welcome', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['welcome'],
        Alias: [],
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
            '\u2318 welcome',
            '',
            '\u2753 Gunakan ;;welcome Untuk Mengirim Pesan Sambutan'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
