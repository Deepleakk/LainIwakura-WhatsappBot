
import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const S = getConfig().ConfigBot.Settings
    const arg = (msg.args?.[0] ?? '').toLowerCase()

    if (arg === 'on' || arg === 'off') {
        S.autoreactjoinandout = arg === 'on'
        saveConfig()
        return msg.reply(`👋 autoreact join/out ${S.autoreactjoinandout ? 'on' : 'off'}`)
    }
    if (arg === 'emoji') {
        const e = msg.args?.[1]
        if (!e) return msg.reply(`emoji kosong · contoh: ${msg.prefix}autoreactjoinandout emoji 👋`)
        S.autoreactjoinandoutemoji = e
        saveConfig()
        return msg.reply(`👋 emoji join/out → ${e}`)
    }
    await msg.reply(
        `👋 autoreact join/out ${S.autoreactjoinandout ? 'on' : 'off'} · emoji ${S.autoreactjoinandoutemoji}\n` +
        `pakai: \`${msg.prefix}autoreactjoinandout on|off\` · \`emoji <emoji>\``
    )
}

export async function command() {
    const data = {
        Token: 0, Name: ['autoreactjoinandout'], Alias: ['reactjoin', 'reactout'], Category: ['owner'],
        Owner: true, Admin: false, Premium: false, Active: true,
        onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 autoreactjoinandout',
            '',
            '❓ Mengatur Reaksi Otomatis Join Dan Keluar',
            '📌 Contoh: <prefix>autoreactjoinandout on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
