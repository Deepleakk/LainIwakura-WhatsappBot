
import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const S = getConfig().ConfigBot.Settings
    const arg = (msg.args?.[0] ?? '').toLowerCase()

    if (arg === 'on' || arg === 'off') {
        S.autoreactsw = arg === 'on'
        saveConfig()
        return msg.reply(`🔥 AutoReact SW ${S.autoreactsw ? '✅ ON' : '❌ OFF'}`)
    }
    if (arg === 'emoji') {
        const e = msg.args?.[1]
        if (!e) return msg.reply(`⚠️ Emoji kosong. Contoh: ${msg.prefix}autoreactsw emoji 🔥`)
        S.autoreactswemoji = e
        saveConfig()
        return msg.reply(`🔥 Emoji SW → *${e}*`)
    }
    await msg.reply(
        `*AutoReact SW* ${S.autoreactsw ? '✅ ON' : '❌ OFF'} · emoji *${S.autoreactswemoji}*\n\n` +
        `${msg.prefix}autoreactsw on|off\n${msg.prefix}autoreactsw emoji <emoji>`
    )
}

export async function command() {
    const data = {
        Token: 0, Name: ['autoreactsw'], Alias: ['reactsw'], Category: ['owner'],
        Owner: true, Admin: false, Premium: false, Active: false,
        onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 autoreactsw',
            '',
            '❓ Mengatur Reaksi Otomatis Status',
            '📌 Contoh: <prefix>autoreactsw on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
