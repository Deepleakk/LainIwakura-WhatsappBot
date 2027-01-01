import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getKoin, tambahKoin, formatKoin } from '../../lib/function/koin.js'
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
            return msg.reply(`pakai: \`${msg.prefix}addkoin <jumlah>\` (tag/reply target)`)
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

        const saldo = tambahKoin(target, jumlah)
        await msg.react('🪙').catch(() => {})
        return msg.reply(`🪙 +${formatKoin(jumlah)} koin ke ${target}\nsaldo: ${formatKoin(saldo ?? getKoin(target))}`)
    } catch (err) {
        if (debugAktif()) logError('addkoin', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'addkoin', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['addkoin'],
        Alias: ['tambahkoin', 'givekoin'],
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
            '\u2318 addkoin',
            '',
            '❓ Menambah Koin User',
            '📌 Contoh: <prefix>addkoin <nomor|reply> <jumlah>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
