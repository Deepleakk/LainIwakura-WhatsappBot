import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { catatHadir, sesiAbsen } from '../../lib/handler/absen.js'

async function run(msg, helper) {
    try {
        const sesi = sesiAbsen(msg.from)
        if (!sesi) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Tidak Ada absen yang kebuka · admin buka dulu `.mulaiabsen <nama>`')
        }
        const num = String(msg.senderBare || msg.senderNumber || '').replace(/[^0-9]/g, '')
        const hasil = catatHadir(msg.from, num, msg.pushName ?? '')
        if (!hasil.ok) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(`${hasil.alasan}${hasil.jumlah ? ` · total ${hasil.jumlah} peserta` : ''}`)
        }
        const daftar = (hasil.hadir ?? [])
            .map((h, i) => `${i + 1}. ${h.nama || h.num}`)
            .join('\n')
        await msg.react('✅').catch(() => {})
        return msg.reply(
            `✅ hadir di *${sesi.nama}* · peserta ke-${hasil.jumlah}\n\n` +
            `📋 *LIST HADIR* (${hasil.jumlah}):\n${daftar}`
        )
    } catch (err) {
        if (debugAktif()) logError('hadir', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'hadir', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['hadir'],
        Alias: ['absen', 'present'],
        Category: ['group'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 hadir',
            '',
            '\u2753 Gunakan ;;hadir Untuk Mengisi Daftar Hadir Absen'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
