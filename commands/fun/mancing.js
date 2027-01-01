import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getUser, upsertUser } from '../../lib/handler/fetchuser.js'
import { addExp } from '../../lib/handler/lid-cache.js'
import { formatKoin, getKoin, tambahKoin } from '../../lib/function/koin.js'
import {
    BAIT_DEV,
    KATALOG_UMPAN,
    LABEL_TIER,
    PELUANG_ANOMALI,
    PELUANG_SAMPAH,
    ROD_DEV,
    ROD_MEMBER,
    batasRod,
    bobotAcak,
    bolehDev,
    cariRod,
    cariUmpan,
    formatKg,
    hadiahAnomali,
    hargaJual,
    ikanAnomali,
    ikanBiasa,
    ikanSampah,
    pilihIkan,
    tierIkan,
    umpanTermahal
} from '../../lib/fun/mancing-data.js'

function pilihAlat(userId, u, dev) {
    const rodNama = dev
        ? String(u.rod ?? ROD_DEV)
        : String(!u.rod || u.rod === ROD_DEV ? ROD_MEMBER : u.rod)
    const rod = cariRod(rodNama) ?? cariRod(ROD_MEMBER)

    let baitNama = dev ? String(u.bait ?? BAIT_DEV) : String(u.bait === BAIT_DEV ? '' : (u.bait ?? ''))
    const stok = (u.umpan && typeof u.umpan === 'object') ? { ...u.umpan } : {}

    let umpan = baitNama ? cariUmpan(baitNama) : null
    if (!umpan) {
        const kandidat = KATALOG_UMPAN
            .filter((x) => !x.dev && Number(stok[x.nama] ?? 0) > 0)
            .sort((a, b) => (b.kualitas ?? 0) - (a.kualitas ?? 0))[0]
        if (kandidat) {
            umpan = kandidat
            baitNama = kandidat.nama
        }
    }
    return { rod, umpan, stok, baitNama }
}

function kurangiUmpan(userId, umpan, stok) {
    if (umpan.dev) return true
    const punya = Number(stok[umpan.nama] ?? 0) || 0
    if (punya <= 0) return false
    stok[umpan.nama] = punya - 1
    if (stok[umpan.nama] <= 0) delete stok[umpan.nama]
    upsertUser(userId, { umpan: stok })
    return true
}

async function kirimAnomali(msg, userId, item, hoki) {
    const bobot = bobotAcak(item, hoki)
    const hadiah = hadiahAnomali()
    tambahKoin(userId, hadiah.koin)
    const skrg = getUser(userId) ?? {}
    upsertUser(userId, {
        ikanTerakhir: item.nama,
        ...(skrg.Token !== -1 ? { Token: Number(skrg.Token ?? 0) + hadiah.token } : {})
    })
    const expAnomali = addExp(userId, 2500)
    await msg.react('🗿').catch(() => {})
    return msg.reply(
        `🗿 ANOMALI! Dapat *${item.nama}* ${formatKg(bobot)}kg\n` +
        `💰 +${formatKoin(hadiah.koin)} Koin, +${formatKoin(hadiah.token)} Token, Koin Sekarang ${formatKoin(getKoin(userId))}` +
        (expAnomali ? `\n⭐ +2.500 Exp${expAnomali.levelUp ? `, Naik Level ${expAnomali.newLevel}` : ''}` : '')
    )
}

async function run(msg, helper) {
    try {
        const userId = msg.senderBare || msg.senderNumber || msg.senderLid
        if (!userId) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.idGagal.join('\n'))
        }

        const u = getUser(userId) ?? {}
        const dev = bolehDev(userId, u)
        const { rod, umpan, stok } = pilihAlat(userId, u, dev)

        if (!umpan) return msg.reply(helper.tanpaUmpan.join('\n'))

        if (!kurangiUmpan(userId, umpan, stok)) {
            await msg.react('🪱').catch(() => {})
            return msg.reply([
                `⚠️ Umpan ${umpan.nama} Habis!`,
                `Beli Dulu Di ;;bait -buy ${umpan.nama} 5 Atau Ganti Di ;;bait -use worm`
            ].join('\n'))
        }

        const hoki = Number(umpan.hoki ?? 0) || 0
        const batas = batasRod(rod)
        const sisaUmpan = umpan.dev ? '∞' : String(stok[umpan.nama] ?? 0)

        const umpanBolehAnomali = umpan.dev || umpan.nama === (umpanTermahal()?.nama ?? 'golden')
        const kenaAnomali = umpanBolehAnomali && Math.random() < PELUANG_ANOMALI
        if (kenaAnomali && ikanAnomali().length) {
            const item = pilihIkan(ikanAnomali(), hoki, umpan.nama) ?? ikanAnomali()[0]
            return await kirimAnomali(msg, userId, item, hoki)
        }

        const apes = Math.random() < PELUANG_SAMPAH
        const item = apes
            ? (ikanSampah()[Math.floor(Math.random() * ikanSampah().length)] ?? null)
            : pilihIkan(ikanBiasa(), hoki, umpan.nama)
        if (!item) {
            await msg.react('🥲').catch(() => {})
            return msg.reply(helper.kolamKosong.join('\n'))
        }

        const favorit = String(item.umpanfavorit ?? '').toLowerCase() === umpan.nama.toLowerCase()
        const bobot = bobotAcak(item, hoki)

        if (bobot > batas) {
            await msg.react('💔').catch(() => {})
            return msg.reply(
                `💔 Putus! ${item.nama} ${formatKg(bobot)}kg, Rod ${rod.nama} Cuma Tahan ${batas}kg\n` +
                `Umpan ${umpan.nama} Hangus, Sisa ${sisaUmpan}`
            )
        }

        if (item.sampah) {
            await msg.react('🥲').catch(() => {})
            return msg.reply(
                `🥲 Apes, Dapat ${item.nama} ${formatKg(bobot)}kg, Tidak Ada Harganya\n` +
                `🎣 ${rod.nama}, 🪱 ${umpan.nama} Sisa ${sisaUmpan}`
            )
        }

        const laku = hargaJual(item, bobot)
        if (laku > 0) tambahKoin(userId, Math.round(laku * 100) / 100)
        upsertUser(userId, { ikanTerakhir: item.nama })

        const expJumlah = Math.max(5, Math.round(bobot * 12) + (favorit ? 10 : 0))
        const expDapat = addExp(userId, expJumlah)

        await msg.react(favorit ? '🎣' : '🐟').catch(() => {})
        const labelTier = LABEL_TIER[tierIkan(item)]
        return msg.reply(
            `🐟 ${item.nama} ${formatKg(bobot)}kg${labelTier !== 'umum' ? ` _[${labelTier}]_` : ''}${favorit ? ' (Doyan Umpan Ini)' : ''}\n` +
            `💰 +${laku} Koin, Koin Sekarang ${formatKoin(getKoin(userId))}\n` +
            `🎣 ${rod.nama}, 🪱 ${umpan.nama} (+${hoki}% Hoki) Sisa ${sisaUmpan}` +
            (expDapat ? `\n⭐ +${formatKoin(expJumlah)} Exp${expDapat.levelUp ? `, Naik Level ${expDapat.newLevel}` : ''}` : '')
        )
    } catch (err) {
        if (debugAktif()) logError('mancing', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'mancing', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['mancing'],
        Alias: ['fishing', 'pancingikan'],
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
            '⌘ 𝕞𝕒𝕟𝕔𝕚𝕟𝕘',
            '',
            '❓ Gunakan ;;mancing Untuk Melempar Pancing',
            '📋 Atur Alat Di ;;rod Dan Umpan Di ;;bait'
        ],
        idGagal: ['⚠️ ID Anda Tidak Terbaca, Coba Lagi.'],
        tanpaUmpan: ['⚠️ Belum Memilih Umpan!', 'Beli Dulu Di ;;bait -buy worm 5', 'Lalu Pakai Di ;;bait -use worm'],
        kolamKosong: ['⚠️ Kolamnya Kosong, Coba Lagi Nanti.'],
        proses: ['⏳ Sedang Melempar Pancing, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}