
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        await msg.client.group.setSetting(msg.from, 'announcement', true)
        await msg.reply('🔒 Grup *DITUTUP* — hanya admin yang bisa kirim pesan.')
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('close', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'close', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['close'],
        Alias: [],
        Category: ['group'],
        Owner: false,
        Admin: true,
        BotAdmin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 close',
            '',
            '\u2753 Gunakan ;;close Untuk Menutup Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
