import hewan from '../../lib/fun/hewan.json' with { type: 'json' }
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { acak, mulaiTebak, samarkanNama } from '../../lib/fun/tebak-game.js'

const BATAS_DETIK = 60

async function run(msg, helper) {
    try {
        const daftar = Object.values(hewan ?? {}).filter(Boolean)
        const nama = acak(daftar)
        if (!nama) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.dataKosong.join('\n'))
        }

        await msg.react('🐾').catch(() => {})
        await mulaiTebak(msg, {
            jenis: 'tebakhewan',
            soal: `🐾 Tebak Hewan\n\n${samarkanNama(nama)}\n\nBalas Jawabannya · ${BATAS_DETIK} Detik · Balas "nyerah" Untuk Menyerah`,
            jawaban: nama,
            batasDetik: BATAS_DETIK
        })
    } catch (err) {
        if (debugAktif()) logError('tebakhewan', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tebakhewan', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['tebakhewan'],
        Alias: ['thewan'],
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
            '⌘ 𝕥𝕖𝕓𝕒𝕜𝕙𝕖𝕨𝕒𝕟',
            '',
            '❓ Gunakan ;;tebakhewan Untuk Memulai Game Tebak Nama Hewan',
            '💰 Jawaban Benar Mendapat Koin'
        ],
        dataKosong: ['⚠️ Data Hewan Kosong.'],
        proses: ['⏳ Sedang Menyiapkan Soal, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}