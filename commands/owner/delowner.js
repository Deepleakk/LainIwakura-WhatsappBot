
import { getOwnerNumbers, getPairingNumber } from '../../lib/handler/owner-store.js'
import { upsertUser } from '../../lib/handler/fetchuser.js'
import { resolveLidToNumber, isLidJid, normalizeNomor, findByNumber } from '../../lib/handler/lid-cache.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const normalize = (raw) => normalizeNomor(raw)

async function jidToNumber(msg, jid) {
    if (!isLidJid(jid)) return normalize(jid)
    return normalize(await resolveLidToNumber(msg.client, msg.from, jid))
}

async function resolveTarget(msg) {
    const rawArg = String(msg.args?.[0] ?? '').trim()
    if (rawArg) {
        const digits = rawArg.replace(/[^0-9]/g, '')
        if (digits.length >= 14) {
            const n = await resolveLidToNumber(msg.client, msg.from, digits + '@lid')
            if (n) return { number: normalize(n), source: 'tag' }
        } else {
            const n = normalize(rawArg)
            if (n) return { number: n, source: 'nomor' }
        }
    }

    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
    if (mentioned) {
        const n = await jidToNumber(msg, mentioned)
        if (n) return { number: n, source: 'tag' }
    }

    const quoted = msg.quoted?.sender
    if (quoted) {
        const n = await jidToNumber(msg, quoted)
        if (n) return { number: n, source: 'reply' }
    }
    return null
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const t = await resolveTarget(msg)
        if (!t) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Penggunaan: ${msg.prefix}delowner <nomor | tag orang | reply pesan>`)
        }
        if (t.number.length >= 14) {
            await msg.react('❌').catch(() => {})
            return msg.reply('lid belum ke-convert ke nomor · tag/reply orangnya di grup atau ketik nomornya')
        }

        const pairing = getPairingNumber()
        if (t.number === pairing) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`+${t.number} itu nomor bot, tetap owner`)
        }
        if (getOwnerNumbers().includes(t.number)) {
            await msg.react('🚫').catch(() => {})
            return msg.reply(`+${t.number} owner dari config.json (dikunci) · hapus manual di config kalau memang mau`)
        }

        const entri = findByNumber(t.number)
        if (entri?.owner !== true && entri?.ownerVia !== 'addowner') {
            await msg.react('❌').catch(() => {})
            return msg.reply(`+${t.number} bukan owner tambahan`)
        }

        try {
            upsertUser(t.number, { owner: false, ownerVia: null })
        } catch (err) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`gagal hapus owner · ${err?.message ?? err}`)
        }

        await msg.react('✅').catch(() => {})
        await msg.reply(`✅ owner tambahan dicabut · +${t.number}\nlid-cache: owner:false (config.json Tidak Diubah)`)
    } catch (err) {
        if (debugAktif()) logError('delowner', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'delowner', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['delowner'],
        Alias: [],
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
            '\u2318 delowner',
            '',
            '❓ Menghapus Owner Bot',
            '📌 Contoh: <prefix>delowner <nomor|reply>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
