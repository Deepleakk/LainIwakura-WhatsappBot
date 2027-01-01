import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const cfg = getConfig()
        const sekarang = cfg?.ConfigBot?.Bot?.Name || ''
        const nama = String(msg.text ?? '').trim()

        if (!nama) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(
                `🤖 *Nama bot sekarang:* ${sekarang || '(kosong)'}\n\n` +
                `\`${msg.prefix}setbotname <nama>\` — ganti nama bot\n` +
                `_Ini hanya nama di bot (menu/caption). Nama profil WA → \`${msg.prefix}sewaname\`_`
            )
        }
        if (nama.length > 40) {
            await msg.react('❌').catch(() => {})
            return msg.reply('nama kepanjangan, maks 40 karakter')
        }

        cfg.ConfigBot ??= {}
        cfg.ConfigBot.Bot ??= {}
        cfg.ConfigBot.Bot.Name = nama
        saveConfig(cfg)

        await msg.react('✅').catch(() => {})
        return msg.reply(
            `✅ *Nama bot diganti*\n` +
            `lama: ${sekarang || '(kosong)'}\n` +
            `baru: *${nama}*\n\n` +
            `_Kepake langsung (ga perlu restart)._`
        )
    } catch (err) {
        if (debugAktif()) logError('setbotname', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setbotname', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setbotname'],
        Alias: ['setnamaBot'.toLowerCase(), 'botname'],
        Category: ['owner'],
        Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setbotname',
            '',
            '❓ Mengganti Nama Bot',
            '📌 Contoh: <prefix>setbotname <nama>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
