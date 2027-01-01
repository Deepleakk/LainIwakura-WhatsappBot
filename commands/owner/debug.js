import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const config = getConfig()
    const setelan = config.ConfigBot.Settings
    const sekarang = setelan.Debug === true
    const arg = String(msg.args[0] ?? '').toLowerCase()

    if (arg !== 'on' && arg !== 'off' && arg !== '') {
        return msg.reply(
            `🐞 *DEBUG* — sekarang *${sekarang ? 'ON' : 'OFF'}*\n\n` +
            `\`${msg.prefix}debug on\` — error ditampilkan penuh\n` +
            `\`${msg.prefix}debug off\` — error jadi kalimat singkat`
        )
    }

    if (arg === '') {
        return msg.reply(`🐞 *Debug*: *${sekarang ? 'ON' : 'OFF'}*`)
    }

    try {
        setelan.Debug = arg === 'on'
        saveConfig(config)
        await msg.react(arg === 'on' ? '🐞' : '✅').catch(() => {})
        return msg.reply(
            arg === 'on'
                ? '🐞 Debug *ON* — error command ditampilkan apa adanya.'
                : '✅ Debug *OFF* — error command dibalas kalimat singkat.'
        )
    } catch (err) {
        if (debugAktif()) logError('debug', err)
        return msg.reply(balasError(msg, 'debug', err))
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['debug'],
        Alias: ['dbg'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 debug',
            '',
            '❓ Mengatur Mode Debug',
            '📌 Contoh: <prefix>debug on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
