import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getKoin, potongKoin, formatKoin } from '../../lib/function/koin.js'
import { cleanId, isLidJid, findByLid } from '../../lib/handler/lid-cache.js'

const normalNomor = (raw) => {
    let d = String(raw ?? '').replace(/[^0-9]/g, '')
    if (d.startsWith('0')) d = '62' + d.slice(1)
    return d.length >= 8 ? d : ''
}

async function run(msg, helper) {
    try {
        const arg = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
        const angka = arg.map((a) => Number(a.replace(/[^0-9]/g, ''))).filter((n) => Number.isFinite(n) && n > 0)
        const jumlah = angka.length ? Math.floor(angka[angka.length - 1]) : 0
        if (!jumlah) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`pakai: \`${msg.prefix}delkoin <jumlah>\` (tag/reply target)`)
        }

        const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
        const dariReply = msg.quoted?.sender
        let target = ''
        if (mentioned) {
            target = isLidJid(mentioned) ? (findByLid(cleanId(mentioned))?.number ?? '') : normalNomor(mentioned)
        } else if (dariReply) {
            target = isLidJid(dariReply) ? (findByLid(cleanId(dariReply))?.number ?? '') : normalNomor(dariReply)
        } else {
            target = normalNomor(arg.find((a) => /[0-9]{8,}/.test(a)) ?? '')
        }
        if (!target) target = normalNomor(msg.senderBare || msg.senderNumber || msg.senderLid)
        if (!target) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Target Tidak Terbaca, Tag Orang Atau Reply Pesannya')
        }

        const saldoAwal = getKoin(target)
        if (saldoAwal <= 0) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(`${target} koinnya kosong`)
        }
        const potong = Math.min(jumlah, saldoAwal)
        const saldo = potongKoin(target, potong)
        await msg.react('🪙').catch(() => {})
        return msg.reply(
            `🪙 -${formatKoin(potong)} koin dari ${target}\nsaldo: ${formatKoin(saldo ?? getKoin(target))}` +
            (potong < jumlah ? `\n(Koinnya Hanya ${formatKoin(saldoAwal)}, Dipotong Semua)` : '')
        )
    } catch (err) {
        if (debugAktif()) logError('delkoin', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'delkoin', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['delkoin'],
        Alias: ['hapuskoin', 'tarikoin'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 delkoin',
            '',
            '❓ Mengurangi Koin User',
            '📌 Contoh: <prefix>delkoin <nomor|reply> <jumlah>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
