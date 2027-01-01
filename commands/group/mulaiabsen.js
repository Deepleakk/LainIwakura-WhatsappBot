import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'
import { bukaAbsen, sesiAbsen } from '../../lib/handler/absen.js'

async function run(msg, helper) {
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const sudah = sesiAbsen(msg.from)
        if (sudah) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(`absen *${sudah.nama}* masih kebuka · ${sudah.hadir?.length ?? 0} peserta\n\ntutup dulu: \`${msg.prefix}stopabsen\``)
        }
        const nama = (msg.args ?? []).join(' ').trim() || getGroup(msg.from)?.GroupSettings?.autoAbsen?.nama || 'Absen'
        const sesi = bukaAbsen(msg.from, { nama })
        await msg.react('🗓️').catch(() => {})
        return msg.reply(
            `🗓️ *${sesi.nama}* dibuka · tutup ${sesi.tutup}\n` +
            `absen sekarang: \`${msg.prefix}hadir\``
        )
    } catch (err) {
        if (debugAktif()) logError('mulaiabsen', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'mulaiabsen', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['mulaiabsen'],
        Alias: ['addabsen', 'absenbaru', 'mulaibsen'],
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
            '\u2318 mulaiabsen',
            '',
            '\u2753 Gunakan ;;mulaiabsen <nama> Untuk Membuka Sesi Absen Baru'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
