import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { cleanId } from '../../lib/handler/lid-cache.js'
import { duaTarget, persenAcak, tierCinta } from '../../lib/function/random-fitur.js'

function namaDari(msg, jid) {
    const angka = cleanId(jid)
    return angka || msg.pushName || 'Dia'
}

async function run(msg, helper) {
    try {
        const dua = duaTarget(msg)
        if (!dua) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const [a, b] = dua
        const persen = persenAcak()
        const namaA = namaDari(msg, a)
        const namaB = namaDari(msg, b)

        await msg.react('💞').catch(() => {})
        return msg.reply(
            `💞 Cek Kecocokan Jodoh\n\n` +
            `@${namaA} & @${namaB}\n` +
            `Kecocokan: ${persen}%\n\n` +
            tierCinta(persen),
            { mentions: [a, b] }
        )
    } catch (err) {
        if (debugAktif()) logError('cekjodoh', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'cekjodoh', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['cekjodoh'],
        Alias: ['jodohcek', 'kecocokan'],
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
            '⌘ cekjodoh',
            '',
            '❓ Gunakan ;;cekjodoh <tag1> & <tag2> Untuk Mengecek Persentase Kecocokan Dua Orang',
            '📌 Tag Dua Orang Sekaligus, Contoh ;;cekjodoh @a & @b',
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
