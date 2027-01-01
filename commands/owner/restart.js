import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.reply('🔁 restart handler + socket…').catch(() => {})
    globalThis.__RESTART_NOTICE = { from: msg.from, key: msg.key }
    process.emit('lainiwakura:restart')
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['restart'],
        Alias: [],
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
            '\u2318 restart',
            '',
            '❓ Memuat Ulang Koneksi',
            '📌 Contoh: <prefix>restart'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
