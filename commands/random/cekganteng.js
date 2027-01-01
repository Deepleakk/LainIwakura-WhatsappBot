import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { labelMutu, persenAcak, targetAtauDiri } from '../../lib/function/random-fitur.js'

async function run(msg, helper) {
    try {
        const target = await targetAtauDiri(msg)
        const persen = persenAcak()
        const nama = target?.nama || msg.pushName || 'Kamu'
        const mentions = target?.jid && !target.diri ? [target.jid] : undefined
        const sebut = target?.mention && !target.diri ? `@${target.mention.replace(/^@/, '')}` : nama

        await msg.react('🔮').catch(() => {})
        return msg.reply(
            `🔮 Cek Ganteng\n\n${sebut}\n` +
            `Hasil: ${persen}%\n\n` +
            labelMutu(persen, 'Ganteng'),
            mentions ? { mentions } : undefined
        )
    } catch (err) {
        if (debugAktif()) logError('cekganteng', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'cekganteng', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['cekganteng'],
        Alias: ['gantengcek'],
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
            '⌘ cekganteng',
            '',
            '❓ Gunakan ;;cekganteng [tag|reply|nomor] Untuk Mengecek Nilai Ganteng Seseorang',
            '📌 Tanpa Argumen Berarti Mengecek Diri Sendiri',
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
