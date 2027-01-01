import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    try {
        const cfg = getConfig()
        const setelan = cfg.ConfigBot.Settings
        const sekarang = setelan.OnlyPrivate === true
        const arg = String(msg.args?.[0] ?? '').toLowerCase()

        if (!arg) {
            await msg.react(sekarang ? '💬' : 'ℹ️').catch(() => {})
            return msg.reply(
                `💬 privateonly ${sekarang ? 'on · hanya private' : 'off · grup + private'}\n` +
                `pakai: \`${msg.prefix}privateonly on\` atau \`off\``
            )
        }
        if (arg !== 'on' && arg !== 'off') {
            await msg.react('❓').catch(() => {})
            return msg.reply(`contoh: ${msg.prefix}privateonly on`)
        }

        const nyala = arg === 'on'
        setelan.OnlyPrivate = nyala
        if (nyala) setelan.OnlyGroup = false
        saveConfig(cfg)

        await msg.react(nyala ? '💬' : '✅').catch(() => {})
        return msg.reply(
            nyala
                ? 'privateonly on · hanya private · onlygroup otomatis OFF'
                : 'privateonly off · grup & private jalan'
        )
    } catch (err) {
        if (debugAktif()) logError('privateonly', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'privateonly', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['privateonly'],
        Alias: ['onlyprivate', 'pconly'],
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
            '\u2318 privateonly',
            '',
            '❓ Membatasi Bot Hanya Di Private',
            '📌 Contoh: <prefix>privateonly on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
