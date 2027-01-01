import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { jadwalSholat } from '../../lib/scraper/jadwal-sholat.js'

const baris = (label, jam) => (jam ? `${label}: ${jam}` : '')

function susunJadwal(d, kota) {
    const j = d.jadwal ?? {}
    const isi = [
        baris('Imsak', j.imsak),
        baris('Subuh', j.subuh),
        baris('Terbit', j.terbit),
        baris('Dzuhur', j.dzuhur),
        baris('Ashar', j.ashar),
        baris('Maghrib', j.maghrib),
        baris('Isya', j.isya)
    ].filter(Boolean).join('\n')

    const tanggal = `${d.tanggalLengkap ?? d.tanggal ?? ''}${d.tanggalHijriah ? ` · ${d.tanggalHijriah}` : ''}`
    return `🕌 *Jadwal Sholat ${d.kota ?? kota}*\n${tanggal}${d.timezone ? `\n_${d.timezone}_` : ''}\n\n${isi}`
}

function susunDaftarKota(d, prefix) {
    const daftar = d.daftarKota ?? []
    return `📋 *Kota Yang Didukung* (${d.total ?? daftar.length})\n` +
        daftar.slice(0, 60).join(', ') +
        `\n\nGunakan ;;jadwalsolat <kota>`
}

async function run(msg, helper) {
    const kota = (msg.args ?? []).join(' ').trim()
    if (!kota) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('🕌').catch(() => {})
    try {
        const [metaInfo, hasil] = await jadwalSholat(kota)
        const d = hasil?.data
        if (!d) {
            await msg.react('❌').catch(() => {})
            return msg.reply(String(metaInfo?.response ?? 'jadwal tidak ditemukan').slice(0, 200))
        }

        if (d.mode === 'daftar-kota') {
            await msg.react('📋').catch(() => {})
            return msg.reply(susunDaftarKota(d, msg.prefix))
        }

        await msg.react('✅').catch(() => {})
        return msg.reply(susunJadwal(d, kota))
    } catch (err) {
        if (debugAktif()) logError('jadwalsolat', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'jadwalsolat', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['jadwalsolat'],
        Alias: ['sholat', 'solat', 'jadwasholat'],
        Category: ['info'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕛𝕒𝕕𝕨𝕒𝕝𝕤𝕠𝕝𝕒𝕥',
            '',
            '❓ Gunakan ;;jadwalsolat <kota> Untuk Melihat Jadwal Sholat Hari Ini',
            '📋 Ketik ;;jadwalsolat request Untuk Daftar Kota'
        ],
        proses: ['⏳ Sedang Mengambil Jadwal Sholat, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}