import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        config.ConfigBot.Settings.Mode = 'self'
        saveConfig(config)
        await msg.react('✅').catch(() => {})
        await msg.reply(
            `✅ Mode *self* — hanya owner yang bisa pakai bot.\n\n` +
            `Mode lain:\n` +
            `\`${msg.prefix}selfadmin\` — owner + admin grup\n` +
            `\`${msg.prefix}selfprem\` — owner + premium\n` +
            `\`${msg.prefix}selfadminprem\` — owner + admin + premium`
        )
    } catch (err) { logError('self', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'self', err))
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['self'],
        Alias: ['modeself'],
        Category: ['owner'],
        Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 self',
            '',
            '❓ Mengaktifkan Mode Self',
            '📌 Contoh: <prefix>self'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
