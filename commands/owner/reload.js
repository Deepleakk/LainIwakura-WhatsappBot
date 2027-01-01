import { loadCommands, bumpHandlerTs } from '../../lib/handler.js'
import { commands as registry } from '../../lib/handler/commandLoader.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    const before = registry.size
    await loadCommands()
    bumpHandlerTs()
    await msg.react('✅').catch(() => {})
    await msg.reply(`♻️ Reload selesai.\nCommand: ${before} → ${registry.size}\n(dispatch + message-handler di-refresh ✓)`)
}

export async function command() {
    const data = {
        Token: 0, Name: ['reload'], Alias: ['refresh'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 reload',
            '',
            '❓ Memuat Ulang Plugin',
            '📌 Contoh: <prefix>reload'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
