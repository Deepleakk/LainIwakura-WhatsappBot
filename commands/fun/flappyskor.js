import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getUser, upsertUser } from '../../lib/handler/fetchuser.js'
import { tambahKoin, formatKoin } from '../../lib/function/koin.js'

const POIN_PER_KOIN = 10
const TOKEN_PER_KOIN = 5
const SKOR_MAKS_WAJAR = 5000

export function hadiahFlappy(skor) {
    const poin = Math.max(0, Math.floor(Number(skor) || 0))
    const koin = Math.floor(poin / POIN_PER_KOIN)
    return { poin, koin, token: koin * TOKEN_PER_KOIN }
}

export function beriHadiahFlappy(userId, skor) {
    const poin = Math.floor(Number(skor) || 0)
    if (!userId) return { ok: false, alasan: 'id user nggak kebaca' }
    if (!Number.isFinite(poin) || poin <= 0) return { ok: false, alasan: 'skor nggak valid' }
    if (poin > SKOR_MAKS_WAJAR) return { ok: false, alasan: 'skor kegedean, curiga' }

    const u = getUser(userId) ?? {}
    const terakhir = Number(u.FlappySkor ?? 0)
    if (poin <= terakhir) {
        return { ok: false, alasan: `skor ${poin} nggak lebih tinggi dari klaim terakhir (${terakhir})` }
    }

    const { koin, token } = hadiahFlappy(poin)
    let saldo = null
    try { if (koin > 0) saldo = tambahKoin(userId, koin) } catch (err) { logError('flappy-koin', err) }
    try {
        const sekarang = getUser(userId) ?? {}
        if (sekarang.Token !== -1) {
            upsertUser(userId, { FlappySkor: poin, Token: Number(sekarang.Token ?? 0) + token })
        } else {
            upsertUser(userId, { FlappySkor: poin })
        }
    } catch (err) { logError('flappy-token', err) }

    return { ok: true, poin, koin, token, saldo }
}

export function bacaSkorBridge(msg) {
    const bahan = [msg?.body, msg?.text, msg?.paramsJson].filter(Boolean).join(' ')
    if (!bahan) return null
    const json = /\{[^{}]*"game"\s*:\s*"(flappy|minesweeper)"[^{}]*\}/i.exec(bahan)
    if (json) {
        const angka = /"(?:skor|tile)"\s*:\s*(\d+)/i.exec(json[0])
        if (angka) return { game: json[1].toLowerCase(), nilai: Number(angka[1]) }
    }
    const tandai = /flappy_skor[^0-9]{0,12}(\d{1,5})/i.exec(bahan)
    if (tandai) return { game: 'flappy', nilai: Number(tandai[1]) }
    const tandaiMine = /minesweeper_tile[^0-9]{0,12}(\d{1,6})/i.exec(bahan)
    return tandaiMine ? { game: 'minesweeper', nilai: Number(tandaiMine[1]) } : null
}

export const TILE_PER_KOIN = 5

export function hadiahMinesweeper(tile) {
    const n = Math.max(0, Math.floor(Number(tile) || 0))
    const koin = Math.floor(n / TILE_PER_KOIN)
    return { tile: n, koin, token: koin }
}

export function beriHadiahMinesweeper(userId, tile) {
    const n = Math.floor(Number(tile) || 0)
    if (!userId) return { ok: false, alasan: 'id user nggak kebaca' }
    if (!Number.isFinite(n) || n <= 0) return { ok: false, alasan: 'jumlah kotak nggak valid' }
    if (n > 200000) return { ok: false, alasan: 'jumlah kotak kegedean, curiga' }

    const u = getUser(userId) ?? {}
    const terakhir = Number(u.MineTile ?? 0)
    if (n <= terakhir) return { ok: false, alasan: `kotak ${n} nggak lebih dari klaim terakhir (${terakhir})` }

    const dapatSebelum = Math.floor(terakhir / TILE_PER_KOIN)
    const dapatSekarang = Math.floor(n / TILE_PER_KOIN)
    const koin = Math.max(0, dapatSekarang - dapatSebelum)
    const token = koin

    let saldo = null
    try { if (koin > 0) saldo = tambahKoin(userId, koin) } catch (err) { logError('mine-koin', err) }
    try {
        const sekarang = getUser(userId) ?? {}
        if (sekarang.Token !== -1) {
            upsertUser(userId, { MineTile: n, Token: Number(sekarang.Token ?? 0) + token })
        } else {
            upsertUser(userId, { MineTile: n })
        }
    } catch (err) { logError('mine-token', err) }

    return { ok: koin > 0, koin, token, tile: n, saldo, pesan: koin > 0 ? undefined : 'belum nyampe 5 kotak' }
}

async function run(msg, helper) {
    try {
        const skor = Number(String(msg.args?.[0] ?? '').replace(/[^0-9]/g, ''))
        if (!skor) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const userId = msg.senderBare || msg.senderNumber || msg.senderLid
        const hasil = beriHadiahFlappy(userId, skor)
        if (!hasil.ok) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`⚠️ ${hasil.alasan}`)
        }

        let infoExp = ''
        try {
            const { addExp } = await import('../../lib/handler/lid-cache.js')
            const exp = addExp(userId, Math.max(5, hasil.poin * 3))
            if (exp) infoExp = `\n⭐ ${exp.levelUp ? `Naik Level ${exp.newLevel}` : `+${Math.max(5, hasil.poin * 3)} Exp`}`
        } catch {}

        await msg.react('🪙').catch(() => {})
        return msg.reply(
            `Skor ${hasil.poin}, +${formatKoin(hasil.koin)} Koin, +${hasil.token} Token\n` +
            `Koin Sekarang: ${formatKoin(hasil.saldo ?? 0)}${infoExp}`
        )
    } catch (err) {
        if (debugAktif()) logError('flappyskor', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'flappyskor', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['flappyskor'],
        Alias: ['flappyklaim', 'skorflappy'],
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
            '⌘ 𝕗𝕝𝕒𝕡𝕡𝕪𝕤𝕜𝕠𝕣',
            '',
            '❓ Gunakan ;;flappyskor <poin> Untuk Klaim Hadiah Game Flappy',
            '🪙 10 Poin = 1 Koin + 5 Token'
        ],
        proses: ['⏳ Sedang Menghitung Hadiah, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
