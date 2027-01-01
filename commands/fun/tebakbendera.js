import bendera from '../../lib/fun/bendera.json' with { type: 'json' }
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { acak, mulaiTebak } from '../../lib/fun/tebak-game.js'

const BATAS_DETIK = 60

async function run(msg, helper) {
    try {
        const soal = acak(bendera)
        if (!soal?.flag || !soal?.answer) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.dataKosong.join('\n'))
        }

        await msg.react('🌍').catch(() => {})
        await mulaiTebak(msg, {
            jenis: 'tebakbendera',
            soal: `🌍 Tebak Negara\n\n${soal.flag}\n\nBalas Jawabannya · ${BATAS_DETIK} Detik · Balas "nyerah" Untuk Menyerah`,
            jawaban: soal.answer,
            batasDetik: BATAS_DETIK
        })
    } catch (err) {
        if (debugAktif()) logError('tebakbendera', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tebakbendera', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['tebakbendera'],
        Alias: ['tbendera', 'tebaknegara'],
        Category: ['fun'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕥𝕖𝕓𝕒𝕜𝕓𝕖𝕟𝕕𝕖𝕣𝕒',
            '',
            '❓ Gunakan ;;tebakbendera Untuk Memulai Game Tebak Negara Dari Emoji Bendera',
            '💰 Jawaban Benar Mendapat Koin'
        ],
        dataKosong: ['⚠️ Data Bendera Kosong.'],
        proses: ['⏳ Sedang Menyiapkan Soal, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}