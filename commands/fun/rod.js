import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getUser, upsertUser } from '../../lib/handler/fetchuser.js'
import { cukupKoin, formatKoin, getKoin, potongKoin } from '../../lib/function/koin.js'
import { KATALOG_ROD, ROD_DEV, ROD_MEMBER, bolehDev, cariRod } from '../../lib/fun/mancing-data.js'

export function daftarRodDimiliki(u = {}, dev = false) {
    const isi = Array.isArray(u.rods) ? u.rods.filter(Boolean) : []
    if (dev) return [...new Set([ROD_DEV, ...isi])]
    const dasar = isi.filter((n) => n !== ROD_DEV)
    return [...new Set([ROD_MEMBER, ...dasar])]
}

const batasTeks = (n) => (Number(n) < 0 ? '∞' : `${n}kg`)

function bacaKondisi(msg) {
    const userId = msg.senderBare || msg.senderNumber || msg.senderLid
    const u = userId ? (getUser(userId) ?? {}) : {}
    const dev = userId ? bolehDev(userId, u) : false
    const punya = daftarRodDimiliki(u, dev)
    const aktif = String(dev ? u.rod ?? ROD_DEV : (u.rod === ROD_DEV ? ROD_MEMBER : u.rod ?? ROD_MEMBER)).toLowerCase()
    return { userId, u, dev, punya, aktif }
}

async function aksiKatalog(msg, helper, { punya, aktif }) {
    await msg.react('🎣').catch(() => {})
    const list = KATALOG_ROD.map((r) => {
        const status = r.nama === aktif ? ' (Dipakai)' : (punya.includes(r.nama) ? ' (Dimiliki)' : '')
        const dev_ = r.dev ? ' [Owner]' : ''
        return `${r.nama}: ${r.dev ? 'Dev' : `${formatKoin(r.harga)} Koin`}, Maks ${batasTeks(r.batasBobot)}${dev_}${status}`
    }).join('\n')
    return msg.reply(`🎣 *Katalog Rod*\n${list}\n\nPunya Anda: ;;rod -list\nBeli: ;;rod -buy <nama>, Pakai: ;;rod -use <nama>`)
}

async function aksiList(msg, helper, { punya, aktif }) {
    await msg.react('🎣').catch(() => {})
    if (!punya.length) return msg.reply(helper.belumPunya.join('\n'))
    const list = punya.map((n) => {
        const r = cariRod(n)
        if (!r) return `${n}`
        return `${r.nama}: Maks ${batasTeks(r.batasBobot)}${r.nama === aktif ? ' (Dipakai)' : ''}`
    }).join('\n')
    return msg.reply(`🎣 *Rod Anda*\n${list}\n\nPakai: ;;rod -use <nama>`)
}

async function aksiBeli(msg, helper, { userId, punya }, nama) {
    const alat = cariRod(nama)
    if (!alat) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.rodTidakAda.join('\n'))
    }
    if (alat.dev) {
        await msg.react('ℹ️').catch(() => {})
        return msg.reply(`${alat.nama} Hanya Untuk Developer, Tidak Dijual`)
    }
    if (punya.includes(alat.nama)) {
        await msg.react('ℹ️').catch(() => {})
        return msg.reply(`Anda Sudah Punya ${alat.nama}`)
    }
    if (!cukupKoin(userId, alat.harga)) {
        await msg.react('💸').catch(() => {})
        return msg.reply(`Koin Kurang. Butuh ${formatKoin(alat.harga)}, Punya ${formatKoin(getKoin(userId))}`)
    }
    potongKoin(userId, alat.harga)
    upsertUser(userId, { rods: [...punya, alat.nama] })
    await msg.react('✅').catch(() => {})
    return msg.reply(`✅ Beli ${alat.nama}, -${formatKoin(alat.harga)} Koin\nPakai: ;;rod -use ${alat.nama}`)
}

async function aksiPakai(msg, helper, { userId, dev, punya }, nama) {
    const alat = cariRod(nama)
    if (!alat) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.rodTidakAda.join('\n'))
    }
    if (alat.dev && !dev) {
        await msg.react('🚫').catch(() => {})
        return msg.reply(`${alat.nama} Hanya Untuk Owner Atau Developer`)
    }
    if (!punya.includes(alat.nama)) {
        await msg.react('❌').catch(() => {})
        return msg.reply(`Belum Punya ${alat.nama}, Beli Dulu Di ;;rod -buy ${alat.nama}`)
    }
    upsertUser(userId, { rod: alat.nama })
    await msg.react('🎣').catch(() => {})
    return msg.reply(`🎣 Sekarang Pakai ${alat.nama}, Tahan ${batasTeks(alat.batasBobot)}`)
}

async function run(msg, helper) {
    try {
        const kondisi = bacaKondisi(msg)
        if (!kondisi.userId) return msg.reply(helper.idGagal.join('\n'))

        const aksi = String(msg.args?.[0] ?? '').toLowerCase().replace(/^-/, '')
        const nama = String(msg.args?.[1] ?? '').toLowerCase()

        if (!aksi) return await aksiKatalog(msg, helper, kondisi)
        if (aksi === 'list' || aksi === 'toko') return await aksiList(msg, helper, kondisi)
        if (aksi === 'buy' || aksi === 'beli') return await aksiBeli(msg, helper, kondisi, nama)
        if (aksi === 'use' || aksi === 'pakai' || aksi === 'equip') return await aksiPakai(msg, helper, kondisi, nama)

        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    } catch (err) {
        if (debugAktif()) logError('rod', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'rod', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['rod'],
        Alias: ['pancing', 'joran'],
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
            '⌘ 𝕣𝕠𝕕',
            '',
            '❓ Gunakan ;;rod Untuk Membuka Katalog Alat Pancing',
            '📋 Sub Command: -list, -buy <nama>, -use <nama>'
        ],
        idGagal: ['⚠️ ID Anda Tidak Terbaca, Coba Lagi.'],
        belumPunya: ['⚠️ Belum Punya Rod, Beli Dulu Di ;;rod -buy kayu-butut'],
        rodTidakAda: ['⚠️ Rod Tidak Ditemukan, Cek ;;rod -list'],
        proses: ['⏳ Sedang Memproses Rod, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}