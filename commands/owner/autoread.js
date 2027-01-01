import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const prefix = msg.prefix || ';;'
    try {
        const config = getConfig()
        const setelan = config?.ConfigBot?.Settings ?? {}
        const aktif = !!(setelan.AutoRead ?? setelan.autoread)

        const arg = String(msg.args?.[0] ?? '').trim().toLowerCase()

        const status = () => msg.reply(
            `autoread: ${aktif ? 'on' : 'off'}\n` +
            `pakai \`${prefix}autoread on\` atau \`${prefix}autoread off\``
        )
        if (arg !== 'on' && arg !== 'off') return status()

        const next = arg === 'on'
        config.ConfigBot.Settings.AutoRead = next
        config.ConfigBot.Settings.autoread = next
        saveConfig(config)

        await msg.react('✅').catch(() => {})
        await msg.reply(`autoread: ${next ? 'on' : 'off'}`)
    } catch (err) {
        if (debugAktif()) logError('autoread', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'autoread', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['autoread'],
        Alias: [],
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
            '\u2318 autoread',
            '',
            '❓ Mengatur Baca Otomatis',
            '📌 Contoh: <prefix>autoread on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
