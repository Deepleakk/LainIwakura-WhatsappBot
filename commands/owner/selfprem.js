import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        config.ConfigBot.Settings.Mode = 'selfprem'
        saveConfig(config)
        await msg.react('✅').catch(() => {})
        await msg.reply('✅ Mode *selfprem* — owner + user premium saja yang bisa pakai bot.')
    } catch (err) { logError('selfprem', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'selfprem', err))
    }
}

export async function command() {
    const data = {
        Token: 0, Name: ['selfprem'], Alias: ['modepremium', 'self-prem'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 selfprem',
            '',
            '❓ Mengatur Self Premium',
            '📌 Contoh: <prefix>selfprem on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
