import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        const val = String(msg.args?.[0] ?? '').trim()
        if (!val || val.length > 3 || /\s/.test(val))
            return msg.reply(`❌ Prefix ga valid.\nContoh: ${msg.prefix}addprefix #`)
        const bot = config.ConfigBot.Bot
        let cur = Array.isArray(bot.Prefix) ? [...bot.Prefix] : [String(bot.Prefix ?? '.')].filter(Boolean)
        if (cur.includes(val)) return msg.reply(`❌ Prefix \`${val}\` udah ada: ${cur.map(p => '\`' + p + '\`').join(', ')}`)
        cur.push(val)
        bot.Prefix = cur
        saveConfig(config)
        await msg.react('✅').catch(() => {})
        await msg.reply(`✅ Prefix ditambah.\nSekarang: ${cur.map(p => '\`' + p + '\`').join(', ')}`)
    } catch (err) { logError('addprefix', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'addprefix', err))
    }
}

export async function command() {
    const data = {
        Token: 0, Name: ['addprefix'], Alias: ['aprefix'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 addprefix',
            '',
            '❓ Menambah Prefix Baru',
            '📌 Contoh: <prefix>addprefix <prefix>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
