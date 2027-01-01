import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { anggotaAcak, pilihAcak, sebut } from '../../lib/function/random-fitur.js'

const KATA = ['Kayaknya', 'Sepertinya', 'Mungkin', 'Dialah', 'Rasanya', 'Bisa Jadi', 'Tebakanku']

async function run(msg, helper) {
    const teks = (msg.args ?? []).join(' ').trim()
    if (!teks) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    try {
        const anggota = await anggotaAcak(msg)
        if (!anggota) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.bukanGrup.join('\n'))
        }

        const kata = pilihAcak(KATA).toLowerCase()
        await msg.react('❓').catch(() => {})
        return msg.reply(`❓ ${teks}\n\n${kata} ${sebut(anggota)}`, { mentions: [anggota.jid] })
    } catch (err) {
        if (debugAktif()) logError('siapakah', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'siapakah', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['siapakah'],
        Alias: ['siapa', 'siapakahini'],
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
            '⌘ siapakah',
            '',
            '❓ Gunakan ;;siapakah <teks> Untuk Menanyakan Siapa Yang Cocok Dengan Pertanyaan Itu',
            '👥 Hanya Bisa Dipakai Di Grup',
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
