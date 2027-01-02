import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import {
    durasiRespond, respondDelayAktif, parseDurasiRespond, RESPOND_MIN_MS
} from '../../lib/handler/respond-delay.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

/**
 * respondspeed — jeda (delay) sebelum bot membalas pesan.
 * Config (Settings): "respondspeed" true/false · "respondtimespeed" "700ms".
 *
 *   .respondspeed                  → lihat status
 *   .respondspeed on               → aktifkan delay
 *   .respondspeed off              → balasan instant
 *   .respondspeed -delay:700ms     → set durasi delay (min 500ms, otomatis ON)
 *   .respondspeed on -delay:1s     → bisa digabung
 *
 * Format lama `.respondspeed 700` tetap didukung (dianggap -delay:700ms).
 */
async function run(msg, helper) {
    try {
        const cfg = getConfig()
        if (!cfg.ConfigBot) cfg.ConfigBot = {}
        if (!cfg.ConfigBot.Settings) cfg.ConfigBot.Settings = {}
        const S = cfg.ConfigBot.Settings
        const mentah = String(msg.text || (msg.args ?? []).join(' ') || '').trim()
        const tokens = mentah ? mentah.split(/\s+/) : []

        if (!tokens.length) {
            const ms = durasiRespond()
            return msg.reply(
                `🐢 *RespondSpeed*\n\n` +
                `Status: ${respondDelayAktif() ? `✅ ON — delay *${ms}ms*` : '❌ OFF — instant'}\n` +
                `Config: \`respondspeed\` ${S.respondspeed !== false} · \`respondtimespeed\` "${S.respondtimespeed ?? '700ms'}"\n\n` +
                `📌 Contoh: ${msg.prefix}respondspeed on\n` +
                `📌 Contoh: ${msg.prefix}respondspeed off\n` +
                `📌 Contoh: ${msg.prefix}respondspeed -delay:700ms`
            )
        }

        let ubahOnOff = null
        let ubahDelay = null
        const sisa = []

        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i]
            let nilaiDelay = null
            const flagNempel = tok.match(/^-delay:(.+)$/i)
            if (flagNempel) {
                nilaiDelay = flagNempel[1]
            } else if (/^-delay$/i.test(tok)) {
                if (tokens[i + 1] !== undefined && !tokens[i + 1].startsWith('-')) {
                    nilaiDelay = tokens[++i]
                } else {
                    sisa.push(tok)
                    continue
                }
            }

            if (nilaiDelay !== null) {
                const ms = parseDurasiRespond(nilaiDelay)
                if (!Number.isFinite(ms)) {
                    return msg.reply(
                        `⚠️ Format delay tidak valid: \`${nilaiDelay}\`\n` +
                        `📌 Contoh: ${msg.prefix}respondspeed -delay:700ms`
                    )
                }
                ubahDelay = ms
                continue
            }

            const low = tok.toLowerCase()
            if (low === 'on' || low === 'off') {
                ubahOnOff = low === 'on'
                continue
            }

            // kompatibel format lama: .respondspeed 700 / 700ms / 1s
            if (/^\d+(?:[.,]\d+)?\s*(ms|msec|s|sec|detik|d)?$/i.test(tok)) {
                const ms = parseDurasiRespond(tok)
                if (Number.isFinite(ms)) {
                    ubahDelay = ms
                    continue
                }
            }
            sisa.push(tok)
        }

        if (sisa.length || (ubahOnOff === null && ubahDelay === null)) {
            return msg.reply(helper.help.join('\n'))
        }

        const catatan = []
        if (ubahDelay !== null) {
            const ms = Math.max(RESPOND_MIN_MS, ubahDelay)
            S.respondtimespeed = `${ms}ms`
            catatan.push(
                `⏱️ Delay respons diatur ke *${ms}ms*` +
                (ubahDelay < RESPOND_MIN_MS ? ` (minimal ${RESPOND_MIN_MS}ms, dinaikkan)` : '')
            )
        }
        if (ubahOnOff !== null) {
            S.respondspeed = ubahOnOff
        } else if (ubahDelay !== null) {
            // set delay sendirian → otomatis ON (sama kayak format lama)
            S.respondspeed = true
        }
        saveConfig(cfg)

        const statusTeks = respondDelayAktif()
            ? `🐢 RespondSpeed ✅ *ON* — balasan ditahan ${durasiRespond()}ms (min ${RESPOND_MIN_MS}ms).`
            : '🐢 RespondSpeed ❌ *OFF* — balasan instant.'
        return msg.reply(catatan.length ? `${catatan.join('\n')}\n${statusTeks}` : statusTeks)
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
            '📌 Contoh: <prefix>respondspeed on',
            '📌 Contoh: <prefix>respondspeed off',
            '📌 Contoh: <prefix>respondspeed -delay:700ms',
            '📌 Bisa digabung: <prefix>respondspeed on -delay:1s'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
