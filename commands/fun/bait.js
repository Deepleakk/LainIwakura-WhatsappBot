import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getUser, upsertUser } from '../../lib/handler/fetchuser.js'
import { cukupKoin, formatKoin, getKoin, potongKoin } from '../../lib/function/koin.js'
import { BAIT_DEV, KATALOG_UMPAN, bolehDev, cariUmpan } from '../../lib/fun/mancing-data.js'

function bacaKondisi(msg) {
    const userId = msg.senderBare || msg.senderNumber || msg.senderLid
    const u = userId ? (getUser(userId) ?? {}) : {}
    const dev = userId ? bolehDev(userId, u) : false
    const stok = (u.umpan && typeof u.umpan === 'object') ? { ...u.umpan } : {}
    const aktif = String(dev ? (u.bait ?? BAIT_DEV) : (u.bait === BAIT_DEV ? '' : u.bait ?? '')).toLowerCase()
    return { userId, u, dev, stok, aktif }
}

async function aksiKatalog(msg, helper, { aktif, stok, dev }) {
    await msg.react('🪱').catch(() => {})
    const list = KATALOG_UMPAN.map((x) => {
        const punya = x.dev ? '∞' : (stok[x.nama] ?? 0)
        const status = x.nama === aktif ? ' (Dipakai)' : ''
        const dev_ = x.dev ? ' [Owner]' : ''
        return `${x.nama}: ${x.dev ? 'Dev' : `${formatKoin(x.harga)} Koin`}, Hoki +${x.hoki}%, Stok ${punya}${dev_}${status}`
    }).join('\n')
    return msg.reply(`🪱 *Katalog Umpan*\n${list}\n\nPunya Anda: ;;bait -list\nBeli: ;;bait -buy <nama> [jumlah], Pakai: ;;bait -use <nama>`)
}

async function aksiList(msg, helper, { aktif, stok, dev }) {
    await msg.react('🪱').catch(() => {})
    const isi = KATALOG_UMPAN.filter((x) => (x.dev ? dev : Number(stok[x.nama] ?? 0) > 0))
    if (!isi.length) return msg.reply(helper.stokKosong.join('\n'))
    const list = isi.map((x) => {
        const punya = x.dev ? '∞' : stok[x.nama]
        return `${x.nama}: Hoki +${x.hoki}%, Stok ${punya}${x.nama === aktif ? ' (Dipakai)' : ''}`
    }).join('\n')
    return msg.reply(`🪱 *Umpan Anda*\n${list}\n\nPakai: ;;bait -use <nama>`)
}

async function aksiBeli(msg, helper, { userId, stok }, nama, jumlah) {
    const umpan = cariUmpan(nama)
    if (!umpan) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.umpanTidakAda.join('\n'))
    }
    if (umpan.dev) {
        await msg.react('ℹ️').catch(() => {})
        return msg.reply(`${umpan.nama} Hanya Untuk Developer, Stoknya Infinite`)
    }
    const total = umpan.harga * jumlah
    if (!cukupKoin(userId, total)) {
        await msg.react('💸').catch(() => {})
        return msg.reply(`Koin Kurang. Butuh ${formatKoin(total)}, Punya ${formatKoin(getKoin(userId))}`)
    }
    potongKoin(userId, total)
    stok[umpan.nama] = (Number(stok[umpan.nama] ?? 0) || 0) + jumlah
    upsertUser(userId, { umpan: stok })
    await msg.react('🪱').catch(() => {})
    return msg.reply(`🪱 +${jumlah} ${umpan.nama}, -${formatKoin(total)} Koin\nStok ${umpan.nama}: ${stok[umpan.nama]}, Hoki +${umpan.hoki}%`)
}

async function aksiPakai(msg, helper, { userId, dev, stok }, nama) {
    const umpan = cariUmpan(nama)
    if (!umpan) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.umpanTidakAda.join('\n'))
    }
    if (umpan.dev && !dev) {
        await msg.react('🚫').catch(() => {})
        return msg.reply(`${umpan.nama} Hanya Untuk Owner Atau Developer`)
    }
    const punyaJumlah = umpan.dev ? Infinity : (Number(stok[umpan.nama] ?? 0) || 0)
    if (!punyaJumlah) {
        await msg.react('❌').catch(() => {})
        return msg.reply(`Stok ${umpan.nama} Habis, Beli Dulu Di ;;bait -buy ${umpan.nama} 5`)
    }
    upsertUser(userId, { bait: umpan.nama })
    await msg.react('🪱').catch(() => {})
    return msg.reply(`🪱 Sekarang Pakai ${umpan.nama}, Hoki +${umpan.hoki}%`)
}

async function run(msg, helper) {
    try {
        const kondisi = bacaKondisi(msg)
        if (!kondisi.userId) return msg.reply(helper.idGagal.join('\n'))

        const aksi = String(msg.args?.[0] ?? '').toLowerCase().replace(/^-/, '')
        const nama = String(msg.args?.[1] ?? '').toLowerCase()
        const jumlah = Math.max(1, Math.min(99, Number(msg.args?.[2] ?? 1) || 1))

        if (!aksi) return await aksiKatalog(msg, helper, kondisi)
        if (aksi === 'list' || aksi === 'toko') return await aksiList(msg, helper, kondisi)
        if (aksi === 'buy' || aksi === 'beli') return await aksiBeli(msg, helper, kondisi, nama, jumlah)
        if (aksi === 'use' || aksi === 'pakai' || aksi === 'equip') return await aksiPakai(msg, helper, kondisi, nama)

        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    } catch (err) {
        if (debugAktif()) logError('bait', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'bait', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['bait'],
        Alias: ['umpan'],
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
            '⌘ 𝕓𝕒𝕚𝕥',
            '',
            '❓ Gunakan ;;bait Untuk Membuka Katalog Umpan Pancing',
            '📋 Sub Command: -list, -buy <nama> [jumlah], -use <nama>'
        ],
        idGagal: ['⚠️ ID Anda Tidak Terbaca, Coba Lagi.'],
        stokKosong: ['⚠️ Stok Umpan Kosong, Beli Dulu Di ;;bait -buy worm 5'],
        umpanTidakAda: ['⚠️ Umpan Tidak Ditemukan, Cek ;;bait -list'],
        proses: ['⏳ Sedang Memproses Umpan, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}