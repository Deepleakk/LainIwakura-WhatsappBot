import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { durasiRespond, respondDelayAktif } from '../../lib/handler/respond-delay.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

/**
 * respondspeed — jeda (delay) sebelum bot membalas pesan.
 * Config (Settings): "respondspeed" true/false · "respondtimespeed" "700ms".
 * true = pakai delay (minimal 500ms) · false = instant.
 */
async function run(msg, helper) {
    try {
        const cfg = getConfig()
        if (!cfg.ConfigBot) cfg.ConfigBot = {}
        if (!cfg.ConfigBot.Settings) cfg.ConfigBot.Settings = {}
        const S = cfg.ConfigBot.Settings
        const arg = String(msg.args?.[0] ?? '').toLowerCase().trim()

        if (arg === 'on' || arg === 'off') {
            S.respondspeed = arg === 'on'
            saveConfig(cfg)
            return msg.reply(
                S.respondspeed
                    ? `🐢 RespondSpeed ✅ *ON* — balasan ditahan ${durasiRespond()}ms (min 500ms).`
                    : '🐢 RespondSpeed ❌ *OFF* — balasan instant.'
            )
        }

        if (arg) {
            const angka = parseInt(arg.replace(/ms$/i, ''), 10)
            if (!Number.isFinite(angka)) return msg.reply(helper.help.join('\n'))
            const ms = Math.max(500, angka)
            S.respondtimespeed = `${ms}ms`
            S.respondspeed = true
            saveConfig(cfg)
            return msg.reply(
                `🐢 Delay respons diatur ke *${ms}ms*` +
                (angka < 500 ? ' (minimal 500ms, dinaikkan)' : '') +
                ` · RespondSpeed ✅ ON.`
            )
        }

        const ms = durasiRespond()
        return msg.reply(
            `🐢 *RespondSpeed*\n\n` +
            `Status: ${respondDelayAktif() ? `✅ ON — delay *${ms}ms*` : '❌ OFF — instant'}\n` +
            `Config: \`respondspeed\` ${S.respondspeed !== false} · \`respondtimespeed\` "${S.respondtimespeed ?? '700ms'}"\n\n` +
            `📌 Contoh: ${msg.prefix}respondspeed 700\n` +
            `📌 Contoh: ${msg.prefix}respondspeed off`
        )
    } catch (err) {
        if (debugAktif()) logError('respondspeed', err)
        await msg.reply(balasError(msg, 'respondspeed', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['respondspeed'],
        Alias: ['respondtimespeed', 'delayrespond'],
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
            '⌘ 𝕣𝕖𝕤𝕡𝕠𝕟𝕕𝕤𝕡𝕖𝕖𝕕',
            '',
            '❓ Mengatur Jeda (Delay) Sebelum Bot Merespons Pesan.',
            '❓ Durasi Dari Config `respondtimespeed` · On/Off Dari `respondspeed`.',
            '❓ Minimal 500ms · Tanpa Argumen Untuk Melihat Status.',
            '📌 Contoh: <prefix>respondspeed 700',
            '📌 Contoh: <prefix>respondspeed off'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
