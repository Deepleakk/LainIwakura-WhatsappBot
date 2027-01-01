import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        config.ConfigBot.Settings.Mode = 'selfadminprem'
        saveConfig(config)
        await msg.react('✅').catch(() => {})
        await msg.reply('✅ Mode *selfadminprem* — owner + admin grup + user premium yang bisa pakai bot.')
    } catch (err) { logError('selfadminprem', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'selfadminprem', err))
    }
}

export async function command() {
    const data = {
        Token: 0, Name: ['selfadminprem'], Alias: ['modeadminpremium', 'self-admin-prem'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 selfadminprem',
            '',
            '❓ Mengatur Self Admin Premium',
            '📌 Contoh: <prefix>selfadminprem on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
