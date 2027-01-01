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
            `🔮 Cek Cantik\n\n${sebut}\n` +
            `Hasil: ${persen}%\n\n` +
            labelMutu(persen, 'Cantik'),
            mentions ? { mentions } : undefined
        )
    } catch (err) {
        if (debugAktif()) logError('cekcantik', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'cekcantik', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['cekcantik'],
        Alias: ['cantikcek'],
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
            '⌘ cekcantik',
            '',
            '❓ Gunakan ;;cekcantik [tag|reply|nomor] Untuk Mengecek Nilai Cantik Seseorang',
            '📌 Tanpa Argumen Berarti Mengecek Diri Sendiri',
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
