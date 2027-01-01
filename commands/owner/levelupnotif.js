import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        const arg = (msg.args?.[0] ?? '').toLowerCase()
        const cur = config.ConfigBot.Settings.levelupnotif !== false

        if (!arg || (arg !== 'on' && arg !== 'off')) {
            await msg.react(cur ? '🔔' : '🔕').catch(() => {})
            return msg.reply(
                `*Level Up Notif: ${cur ? '🔔 ON' : '🔕 OFF'}*\n\n` +
                `Nyalain : \`${msg.prefix}levelupnotif on\`\n` +
                `Matiin  : \`${msg.prefix}levelupnotif off\``
            )
        }

        const next = arg === 'on'
        config.ConfigBot.Settings.levelupnotif = next
        saveConfig(config)
        await msg.react(next ? '✅' : '🔕').catch(() => {})
        await msg.reply(`${next ? '🔔' : '🔕'} Level Up Notif *${next ? 'ON' : 'OFF'}*`)
    } catch (err) { logError('levelupnotif', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'levelupnotif', err))
    }
}

export async function command() {
    const data = {
        Token: 0, Name: ['levelupnotif'], Alias: ['lvlnotif', 'levelnotif'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 levelupnotif',
            '',
            '❓ Mengatur Notifikasi Naik Level',
            '📌 Contoh: <prefix>levelupnotif on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
