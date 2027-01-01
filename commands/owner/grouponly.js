import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const config = getConfig()
    const setelan = config.ConfigBot.Settings
    const sekarang = setelan.OnlyGroup === true
    const arg = String(msg.args[0] ?? '').toLowerCase()

    if (arg !== 'on' && arg !== 'off' && arg !== '') {
        return msg.reply(
            `⚙️ group only · ${sekarang ? 'on, hanya grup' : 'off, grup + private'}\n` +
            `owner & command penting (anticall/antibug) tetap jalan di private\n` +
            `pakai: \`${msg.prefix}grouponly on\` atau \`off\`` +
            `\`${msg.prefix}grouponly\` — lihat status`
        )
    }

    if (arg === '') {
        return msg.reply(`⚙️ group only ${sekarang ? 'on · hanya grup' : 'off · grup + private'}`)
    }

    const next = arg === 'on'
    await msg.react('⏳').catch(() => {})
    try {
        setelan.OnlyGroup = next
        if (next) setelan.OnlyPrivate = false
        saveConfig(config)
        await msg.react('✅').catch(() => {})
        await msg.reply(`✅ group only ${next ? 'on · Bot Hanya Menanggapi Di Grup' : 'off · grup & private'}`)
    } catch (err) {
        if (debugAktif()) logError('grouponly', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'grouponly', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['grouponly'],
        Alias: ['onlygroup', 'gconly'],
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
            '\u2318 grouponly',
            '',
            '❓ Membatasi Bot Hanya Di Grup',
            '📌 Contoh: <prefix>grouponly on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
