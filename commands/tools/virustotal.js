import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { cekVirusTotal, jenisTarget } from '../../lib/scraper/virustotal.js'

function buatLaporan(hasil) {
    const aman = hasil.deteksi === 0
    return {
        aman,
        teks: `${aman ? '✅' : '⚠️'} *${hasil.nama}*\n` +
            `🧩 Jenis: ${hasil.jenis} · ${hasil.kelas ?? '-'}\n` +
            `🦠 Deteksi: *${hasil.deteksi}/${hasil.total}*${aman ? ' (Bersih)' : ' Engine Menandai Bahaya'}\n` +
            (hasil.mentah?.reputasi != null ? `⭐ Reputasi: ${hasil.mentah.reputasi}\n` : '') +
            (hasil.link ? `🔗 ${hasil.link}` : '')
    }
}

async function run(msg, helper) {
    const target = (msg.args ?? []).join(' ').trim()
    if (!target) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    if (!jenisTarget(target)) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.formatSalah.join('\n'))
    }

    await msg.react('🛡️').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const hasil = await cekVirusTotal(target)
        if (!hasil.ok) {
            await msg.react('❌').catch(() => {})
            if (/API key/i.test(String(hasil.alasan))) {
                return msg.reply(helper.helpApiKey.join('\n'))
            }
            return msg.reply(`❌ ${hasil.alasan}`)
        }

        const laporan = buatLaporan(hasil)
        await msg.react(laporan.aman ? '✅' : '⚠️').catch(() => {})
        return msg.reply(laporan.teks)
    } catch (err) {
        if (debugAktif()) logError('virustotal', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'virustotal', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['virustotal'],
        Alias: ['vt', 'vtcheck'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕧𝕚𝕣𝕦𝕤𝕥𝕠𝕥𝕒𝕝',
            '',
            '❓ Memeriksa Tautan, Domain, IP, Atau Hash File Di VirusTotal.',
            '❓ Contoh: ⌘ Virustotal https://contoh.com',
            '❓ Untuk APK: Kirim Hash SHA256 File APK.'
        ],
        formatSalah: ['⚠️ Format Tidak Dikenali!', 'Kirim URL, Domain, IP, Atau Hash File.'],
        helpApiKey: [
            '⚠️ API Key VirusTotal Belum Diisi!',
            'Isi Di config.json Pada ConfigBot.ApiKeys.VirusTotal.',
            'Dapatkan Gratis Di virustotal.com.'
        ],
        proses: ['⏳ Sedang Memeriksa Di VirusTotal, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}