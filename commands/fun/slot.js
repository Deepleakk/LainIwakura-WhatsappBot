import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    TARUHAN_MIN_SLOT,
    cukupKoin,
    formatKoin,
    getKoin,
    potongKoin,
    tambahKoin
} from '../../lib/function/koin.js'
import { idUser } from '../../lib/fun/taruhan.js'

const SIMBOL = ['🍒', '🍋', '🔔', '⭐', '💎']

function putarSimbol() {
    const acak = () => SIMBOL[Math.floor(Math.random() * SIMBOL.length)]
    return { a: acak(), b: acak(), c: acak() }
}

function hitungKali({ a, b, c }) {
    if (a === b && b === c) return a === '💎' ? 20 : 10
    if (a === b || b === c || a === c) return 2
    return 0
}

async function run(msg, helper) {
    const user = idUser(msg)
    try {
        const taruhan = parseInt(String(msg.args?.[0] ?? ''), 10)
        if (!Number.isInteger(taruhan) || taruhan <= 0) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }
        if (taruhan < TARUHAN_MIN_SLOT) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.minimal[0]} ${formatKoin(TARUHAN_MIN_SLOT)} Koin`)
        }
        if (!cukupKoin(user, taruhan) || !potongKoin(user, taruhan)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.koinKurang.join('\n'))
        }

        const simbol = putarSimbol()
        const baris = `${simbol.a} │ ${simbol.b} │ ${simbol.c}`
        const kali = hitungKali(simbol)

        const menang = Math.round(taruhan * kali)
        const saldo = menang ? tambahKoin(user, menang) : getKoin(user)

        try {
            const { addExp } = await import('../../lib/handler/lid-cache.js')
            addExp(user, menang ? 30 : 8)
        } catch {}

        await msg.react(kali ? (kali >= 10 ? '🎉' : '✅') : '💸').catch(() => {})
        return msg.reply(
            `🎰 ${baris}\n\n` +
            (menang
                ? `🎉 Menang *${formatKoin(menang)}* Koin (${kali}x)\n💰 Saldo: *${formatKoin(saldo)}*`
                : `💸 Belum Beruntung, -${formatKoin(taruhan)} Koin\n💰 Saldo: *${formatKoin(saldo)}*`)
        )
    } catch (err) {
        if (debugAktif()) logError('slot', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'slot', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['slot'],
        Alias: ['slotmachine', 'judi'],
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
            '⌘ 𝕤𝕝𝕠𝕥',
            '',
            '❓ Gunakan ;;slot <taruhan> Untuk Bermain Mesin Slot Koin',
            '🎰 3 Simbol Sama Menang 10x, 💎 Jackpot 20x, 2 Simbol Sama Balik 2x'
        ],
        minimal: ['⚠️ Minimal Taruhan'],
        koinKurang: ['⚠️ Koin Tidak Cukup.'],
        proses: ['⏳ Sedang Memutar Slot, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}