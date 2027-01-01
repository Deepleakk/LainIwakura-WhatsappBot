import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { pilihAcak } from '../../lib/function/random-fitur.js'

const JAWABAN = [
    'Karena Sudah Semestinya Begitu',
    'Mungkin Tidak',
    'Iya, Jelas Iya',
    'Tidak Mungkin',
    'Bisa Jadi Iya, Bisa Jadi Tidak',
    'Sudah Pasti Begitu',
    'Belum Tentu',
    'Tanyakan Lagi Nanti',
    'Sepertinya Iya',
    'Jangan Berharap Banyak'
]

async function run(msg, helper) {
    const teks = (msg.args ?? []).join(' ').trim()
    if (!teks) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    try {
        await msg.react('❓').catch(() => {})
        return msg.reply(`❓ ${teks}\n\n${pilihAcak(JAWABAN)}`)
    } catch (err) {
        if (debugAktif()) logError('apakah', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'apakah', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['apakah'],
        Alias: ['apa', 'apakahini'],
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
            '⌘ apakah',
            '',
            '❓ Gunakan ;;apakah <pertanyaan> Untuk Menjawab Pertanyaan Secara Acak'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
