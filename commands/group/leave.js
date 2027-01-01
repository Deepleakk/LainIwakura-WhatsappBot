
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const sub = String(msg.args?.[0] ?? '').trim().toLowerCase()
    if (!['confirm', 'ya', 'yes', '-y'].includes(sub)) {
        await msg.react('❓').catch(() => {})
        return msg.reply(
            `⚠️ Yakin Ingin Mengeluarkan Bot Dari Grup Ini?\n` +
            `Ketik \`${msg.prefix}leave confirm\` Untuk Melanjutkan.`
        )
    }

    await msg.react('👋').catch(() => {})
    try {
        await msg.reply('👋 Bot Keluar Dari Grup.')
        await msg.client.group.leaveGroup([msg.from])
    } catch (err) {
        if (debugAktif()) logError('leave', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'leave', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['leave'],
        Alias: ['left', 'kickme'],
        Category: ['group'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 leave',
            '',
            '\u2753 Gunakan ;;leave Untuk Keluar Dari Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
