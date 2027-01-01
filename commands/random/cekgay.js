import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { persenAcak, targetAtauDiri } from '../../lib/function/random-fitur.js'

function statusGay(persen) {
    if (persen <= 15) return 'Aman Banget, Kamu Masih Lurus Total'
    if (persen <= 35) return 'Masih Aman, Cuma Kadang Agak Mencurigakan'
    if (persen <= 55) return 'Setengah-Setengah Nih, Hati-Hati Ya'
    if (persen <= 75) return 'Lumayan Tinggi Nih, Mulai Kelihatan Gejalanya'
    if (persen <= 90) return 'Waduh, Udah Hampir Fix Belok Nih'
    return 'Fix 100% Pelangi Sejati, Tidak Bisa Diselamatkan'
}

async function run(msg, helper) {
    try {
        const target = await targetAtauDiri(msg)
        const persen = persenAcak()
        const nama = target?.nama || msg.pushName || 'Kamu'
        const mentions = target?.jid && !target.diri ? [target.jid] : undefined
        const sebut = target?.mention && !target.diri ? `@${target.mention.replace(/^@/, '')}` : nama

        await msg.react('🔮').catch(() => {})
        return msg.reply(
            `🔮 Cek Gay\n\n${sebut}\n` +
            `Hasil: ${persen}%\n\n` +
            statusGay(persen),
            mentions ? { mentions } : undefined
        )
    } catch (err) {
        if (debugAktif()) logError('cekgay', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'cekgay', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['cekgay'],
        Alias: ['gaycek'],
        Category: ['random'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ cekgay',
            '',
            '❓ Gunakan ;;cekgay [tag|reply|nomor] Untuk Mengecek Nilai Gay Seseorang',
            '📌 Tanpa Argumen Berarti Mengecek Diri Sendiri',
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
