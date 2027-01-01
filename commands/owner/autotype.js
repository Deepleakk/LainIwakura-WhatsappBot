
import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const cfg = getConfig()
    const S = cfg.ConfigBot.Settings
    const arg = (msg.args?.[0] ?? '').toLowerCase()
    if (arg === 'on' || arg === 'off') {
        S.AutoType = arg === 'on'
        saveConfig()
        return msg.reply(`⌨️ AutoType ${S.AutoType ? '✅ ON (indikator mengetik aktif)' : '❌ OFF'}`)
    }
    await msg.reply(
        `*AutoType* sekarang: ${S.AutoType ? '✅ ON' : '❌ OFF'}\n\n` +
        `${msg.prefix}autotype on\n${msg.prefix}autotype off`
    )
}

export async function command() {
    const data = {
        Token: 0, Name: ['autotype'], Alias: ['typing'], Category: ['owner'],
        Owner: true, Admin: false, Premium: false, Active: true,
        onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 autotype',
            '',
            '❓ Mengatur Ketik Otomatis',
            '📌 Contoh: <prefix>autotype on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
