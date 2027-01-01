
import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const S = getConfig().ConfigBot.Settings
    const arg = (msg.args?.[0] ?? '').toLowerCase()
    if (arg === 'on' || arg === 'off') {
        S.AntiCall = arg === 'on'
        saveConfig()
        return msg.reply(`📵 AntiCall ${S.AntiCall ? '✅ ON (panggilan masuk auto-reject)' : '❌ OFF'}`)
    }
    await msg.reply(
        `*AntiCall* sekarang: ${S.AntiCall ? '✅ ON' : '❌ OFF'}\n\n` +
        `${msg.prefix}anticall on\n${msg.prefix}anticall off`
    )
}

export async function command() {
    const data = {
        Token: 0, Name: ['anticall'], Alias: [], Category: ['owner'],
        Owner: true, Admin: false, Premium: false, Active: true,
        onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 anticall',
            '',
            '❓ Mengatur Anti Panggilan',
            '📌 Contoh: <prefix>anticall on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
