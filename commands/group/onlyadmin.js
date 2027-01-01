import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let g = getGroup(msg.from)
        if (!g) {
            try { await fetchGroupInfo(msg.client, msg.from) } catch { }
            g = getGroup(msg.from)
        }
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('grup belum ke-fetch, coba lagi bentar')
        }

        const arg = String(msg.args?.[0] ?? '').toLowerCase().trim()
        const sekarang = g.OnlyAdmin === true
        if (!arg) {
            await msg.react(sekarang ? '🛡️' : 'ℹ️').catch(() => {})
            return msg.reply(
                `🛡️ onlyadmin ${sekarang ? 'aktif, Hanya Admin yang bisa pakai bot' : 'nonaktif, semua member boleh'}\n` +
                `pakai: \`${msg.prefix}onlyadmin on\` atau \`off\``
            )
        }
        const nyala = ['on', 'true', '1', 'aktif', 'enable'].includes(arg)
        const mati = ['off', 'false', '0', 'disable', 'nonaktif'].includes(arg)
        if (!nyala && !mati) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`pilihan ${arg} Tidak Dikenal · pakai on/off`)
        }
        updateGroup(msg.from, { OnlyAdmin: nyala })
        await msg.react(nyala ? '🛡️' : '✅').catch(() => {})
        return msg.reply(
            nyala
                ? `🛡️ *OnlyAdmin AKTIF* — sekarang Hanya Admin grup (dan owner) yang bisa pakai bot di sini.`
                : `✅ *OnlyAdmin NONAKTIF* — semua member boleh pakai bot lagi.`
        )
    } catch (err) {
        if (debugAktif()) logError('onlyadmin', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'onlyadmin', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['onlyadmin'],
        Alias: ['hanyaadmin', 'adminonly'],
        Category: ['group'],
        Owner: false, Admin: true, Premium: false,
        Active: true, onlyGroup: true, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 onlyadmin',
            '',
            '\u2753 Gunakan ;;onlyadmin on|off Untuk Membatasi Bot Hanya Untuk Admin'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
