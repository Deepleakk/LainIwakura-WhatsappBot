import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        const val = String(msg.args?.[0] ?? '').trim()
        if (!val) return msg.reply(`❌ Sebutkan prefix yang mau dihapus.\nContoh: ${msg.prefix}delprefix !`)
        const bot = config.ConfigBot.Bot
        let cur = Array.isArray(bot.Prefix) ? [...bot.Prefix] : [String(bot.Prefix ?? '.')].filter(Boolean)
        if (!cur.includes(val)) return msg.reply(`❌ Prefix \`${val}\` ga ada di list: ${cur.map(p => '\`' + p + '\`').join(', ')}`)
        if (cur.length === 1) return msg.reply(`Ga bisa hapus prefix terakhir. Pakai .setprefix buat ganti.`)
        cur = cur.filter(x => x !== val)
        bot.Prefix = cur
        saveConfig(config)
        await msg.react('✅').catch(() => {})
        await msg.reply(`✅ Prefix \`${val}\` dihapus.\nSekarang: ${cur.map(p => '\`' + p + '\`').join(', ')}`)
    } catch (err) { logError('delprefix', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'delprefix', err))
    }
}

export async function command() {
    const data = {
        Token: 0, Name: ['delprefix'], Alias: ['dprefix'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 delprefix',
            '',
            '❓ Menghapus Prefix',
            '📌 Contoh: <prefix>delprefix <prefix>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
