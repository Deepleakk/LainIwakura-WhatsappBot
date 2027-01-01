
import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const S = getConfig().ConfigBot.Settings
    const arg = (msg.args?.[0] ?? '').toLowerCase()

    if (arg === 'on' || arg === 'off') {
        S.AntiSpam = arg === 'on'
        saveConfig()
        return msg.reply(`🛑 antispam ${S.AntiSpam ? 'on' : 'off'} · rate limit command`)
    }
    if (arg === 'rate') {
        const n = parseInt(msg.args?.[1], 10)
        if (!Number.isFinite(n) || n < 0) return msg.reply(`⚠️ Angka ga valid. Contoh: ${msg.prefix}antispam rate 1000`)
        S.AntiSpamRateLimit = n
        saveConfig()
        return msg.reply(`⏱️ Rate limit command → *${n}ms*${S.AntiSpam ? '' : '\n(tapi AntiSpam lagi OFF)'}`)
    }
    await msg.reply(
        `🛑 antispam ${S.AntiSpam ? 'on' : 'off'} · rate ${S.AntiSpamRateLimit}ms · command doang, chat biasa lewat\n` +
        `pakai: \`${msg.prefix}antispam on|off\` · \`rate <ms>\``
    )
}

export async function command() {
    const data = {
        Token: 0, Name: ['antispam'], Alias: [], Category: ['owner'],
        Owner: true, Admin: false, Premium: false, Active: true,
        onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 antispam',
            '',
            '❓ Mengatur Anti Spam',
            '📌 Contoh: <prefix>antispam on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
