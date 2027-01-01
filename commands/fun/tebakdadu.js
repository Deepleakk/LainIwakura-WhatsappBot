import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    TARUHAN_MIN_DADU,
    cukupKoin,
    formatKoin,
    getKoin,
    potongKoin,
    tambahKoin
} from '../../lib/function/koin.js'
import { idUser, pasangTaruhan } from '../../lib/fun/taruhan.js'

const DADU = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅']

const kaliMenang = (angka) => Math.max(2, Math.min(6, Number(angka) || 2))

function pesanHasil({ hasil, angka, taruhan, kali, saldo, menang, expDadu }) {
    return `${DADU[hasil - 1]} *${hasil}* — Taruhanmu *${angka}*\n\n` +
        (menang
            ? `🎉 Menang ${kali}x, +${formatKoin(taruhan * kali)} Koin\n💰 Saldo: *${formatKoin(saldo)}*` +
                (expDadu ? `\n⭐ +${expDadu.levelUp ? `Naik Level ${expDadu.newLevel}` : 'Exp'}` : '')
            : `💸 Kalah, -${formatKoin(taruhan)} Koin\n💰 Saldo: *${formatKoin(saldo)}*`)
}

async function prosesTaruhan({ taruhan, pesan, user, angka, helper }) {
    if (taruhan < TARUHAN_MIN_DADU) {
        return pesan.reply(`${helper.minimal[0]} ${formatKoin(TARUHAN_MIN_DADU)} Koin`)
    }
    if (!cukupKoin(user, taruhan) || !potongKoin(user, taruhan)) {
        return pesan.reply(helper.koinKurang.join('\n'))
    }

    const hasil = 1 + Math.floor(Math.random() * 6)
    const menang = hasil === angka
    let saldo = getKoin(user)
    const kali = kaliMenang(angka)
    if (menang) saldo = tambahKoin(user, taruhan * kali)

    let expDadu = null
    if (menang) {
        try {
            const { addExp } = await import('../../lib/handler/lid-cache.js')
            expDadu = addExp(user, 20 + kali * 5)
        } catch {}
    }

    await pesan.react(menang ? '🎉' : '💸').catch(() => {})
    return pesan.reply(pesanHasil({ hasil, angka, taruhan, kali, saldo, menang, expDadu }))
}

async function run(msg, helper) {
    const user = idUser(msg)
    try {
        const angka = parseInt(String(msg.args?.[0] ?? ''), 10)
        if (!Number.isInteger(angka) || angka < 1 || angka > 6) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        if (!cukupKoin(user, TARUHAN_MIN_DADU)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.koinKurang.join('\n'))
        }

        pasangTaruhan({
            chat: msg.from,
            user,
            jenis: 'dadu',
            data: { angka },
            onJawab: (taruhan, pesan) => prosesTaruhan({ taruhan, pesan, user, angka, helper })
        })

        await msg.react('🎲').catch(() => {})
        return msg.reply(
            `🎲 Taruhan Angka *${angka}*\n` +
            `Silakan Masukan Jumlah Koin Taruhan, Minimal ${formatKoin(TARUHAN_MIN_DADU)} Koin`
        )
    } catch (err) {
        if (debugAktif()) logError('tebakdadu', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tebakdadu', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['tebakdadu'],
        Alias: ['dadu'],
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
            '⌘ 𝕥𝕖𝕓𝕒𝕜𝕕𝕒𝕕𝕦',
            '',
            '❓ Gunakan ;;tebakdadu <1-6> Untuk Menebak Angka Dadu',
            '💰 Lalu Masukan Jumlah Koin Taruhan, Minimal 1.000 Koin'
        ],
        minimal: ['⚠️ Minimal Taruhan'],
        koinKurang: ['⚠️ Koin Tidak Cukup.'],
        proses: ['⏳ Sedang Mengocok Dadu, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}