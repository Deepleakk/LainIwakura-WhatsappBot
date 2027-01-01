import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { anggotaAcak, sebut } from '../../lib/function/random-fitur.js'

async function run(msg, helper) {
    try {
        const anggota = await anggotaAcak(msg)
        if (!anggota) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.bukanGrup.join('\n'))
        }

        await msg.react('💘').catch(() => {})
        return msg.reply(
            `💘 Jodoh Untukmu Hari Ini\n\n${sebut(anggota)}\n\n` +
            'Jangan Dijadikan Serius, Ini Cuma Iseng Belaka',
            { mentions: [anggota.jid] }
        )
    } catch (err) {
        if (debugAktif()) logError('jodoh', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'jodoh', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['jodoh'],
        Alias: ['jodohkan', 'carijodoh'],
        Category: ['random'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ jodoh',
            '',
            '❓ Gunakan ;;jodoh Untuk Memilih Satu Anggota Grup Secara Acak Sebagai Jodoh',
            '👥 Hanya Bisa Dipakai Di Grup',
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
