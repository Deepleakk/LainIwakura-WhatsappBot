import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        config.ConfigBot.Settings.Mode = 'selfadmin'
        saveConfig(config)
        await msg.react('✅').catch(() => {})
        await msg.reply('✅ Mode *selfadmin* — owner + admin grup saja yang bisa pakai bot.')
    } catch (err) { logError('selfadmin', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'selfadmin', err))
    }
}

export async function command() {
    const data = {
        Token: 0, Name: ['selfadmin'], Alias: ['modeadmin', 'self-admin'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 selfadmin',
            '',
            '❓ Mengatur Self Admin',
            '📌 Contoh: <prefix>selfadmin on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
