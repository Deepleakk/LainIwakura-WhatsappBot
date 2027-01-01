import { catatNotaRestart, mintaRestart } from '../../lib/handler/restart-manager.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.reply('♻️ *RESTART PROSES* — bot bakal mati & nyala lagi sebagai proses baru…').catch(() => {})
    catatNotaRestart(msg.from, { key: msg.key })
    await mintaRestart('manual', { segera: true }).catch(() => {})
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['restartfull'],
        Alias: ['restartp'],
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
            '\u2318 restartfull',
            '',
            '❓ Memulai Ulang Proses Bot',
            '📌 Contoh: <prefix>restartfull'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
