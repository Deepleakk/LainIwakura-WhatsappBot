import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        const val = String(msg.args?.[0] ?? '').trim()
        if (!val || val.length > 3 || /\s/.test(val))
            return msg.reply(`❌ Prefix ga valid (maks 3 char, tanpa spasi).\nContoh: ${msg.prefix}setprefix !`)
        config.ConfigBot.Bot.Prefix = [val]
        saveConfig(config)
        await msg.react('✅').catch(() => {})
        await msg.reply(`✅ Prefix diganti ke \`${val}\``)
    } catch (err) { logError('setprefix', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setprefix', err))
    }
}

export async function command() {
    const data = {
        Token: 0, Name: ['setprefix'], Alias: ['sprefix'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setprefix',
            '',
            '❓ Mengganti Prefix',
            '📌 Contoh: <prefix>setprefix <prefix>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
