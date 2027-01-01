import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

const helpText = (prefix) =>
    `🔞 nsfw — command 18+ di grup ini\n` +
    `pakai: \`${prefix}nsfw on\` atau \`off\` · default off, khusus admin`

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

        const arg = String(msg.args?.[0] ?? '').trim().toLowerCase()
        const sekarang = g.Nsfw === true

        if (!arg) {
            await msg.react(sekarang ? '🔞' : 'ℹ️').catch(() => {})
            return msg.reply(
                `🔞 nsfw di grup ini: ${sekarang ? 'aktif' : 'nonaktif'}\n\n` + helpText(msg.prefix)
            )
        }

        const nyala = ['on', 'true', '1', 'enable', 'aktif'].includes(arg)
        const mati = ['off', 'false', '0', 'disable', 'nonaktif'].includes(arg)
        if (!nyala && !mati) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`pilihan ${arg} Tidak Dikenal\n\n` + helpText(msg.prefix))
        }

        const baru = nyala
        updateGroup(msg.from, { Nsfw: baru })
        await msg.react(baru ? '🔞' : '✅').catch(() => {})
        return msg.reply(
            baru
                ? `🔞 *NSFW AKTIF*\nKategori & command NSFW sekarang muncul di menu/allmenu.`
                : `✅ *NSFW NONAKTIF*\nKategori & command NSFW disembunyikan dari menu/allmenu.`
        )
    } catch (err) {
        if (debugAktif()) logError('nsfw', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'nsfw', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['nsfw'],
        Alias: ['nsfwswitch', 'setnsfw'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 nsfw',
            '',
            '\u2753 Gunakan ;;nsfw on|off Untuk Mengatur Konten NSFW Di Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
