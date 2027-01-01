
import { getOwnerNumbers, getPairingNumber } from '../../lib/handler/owner-store.js'
import { upsertUser } from '../../lib/handler/fetchuser.js'
import { resolveLidToNumber, isLidJid, findByNumber, normalizeNomor } from '../../lib/handler/lid-cache.js'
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

    const quoted = msg.quoted?.sender
    if (quoted) {
        const n = await jidToNumber(msg, quoted)
        if (n) return { number: n, source: 'reply' }
    }

    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
    if (mentioned) {
        const n = await jidToNumber(msg, mentioned)
        if (n) return { number: n, source: 'tag' }
    }
    return null
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const t = await resolveTarget(msg)
        if (!t) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Penggunaan: ${msg.prefix}addowner <nomor | reply pesan | tag orang>`)
        }
        if (t.number.length >= 14) {
            await msg.react('❌').catch(() => {})
            return msg.reply('lid belum ke-convert ke nomor · tag/reply orangnya di grup atau ketik nomornya')
        }

        const mancing = getPairingNumber()
        const already = getOwnerNumbers()
        if (t.number === mancing || already.includes(t.number)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`❌ +${t.number} sudah menjadi owner.`)
        }

        try {
            upsertUser(t.number, { owner: true, ownerVia: 'addowner' })
        } catch (err) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`❌ Gagal jadikan owner: ${err?.message ?? err}`)
        }

        const name = findByNumber(t.number)?.name || 'Owner'
        await msg.react('✅').catch(() => {})
        await msg.reply(
            `✅ Owner ditambahkan:\n+${t.number} (${name}, via ${t.source})\n` +
            `lid-cache: owner:true (ownerVia addowner)\n` +
            `config.json: Tidak Diubah, Hanya Bootstrap Dan Proteksi`
        )
    } catch (err) {
        if (debugAktif()) logError('addowner', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'addowner', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['addowner'],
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
            '\u2318 addowner',
            '',
            '❓ Menambah Owner Bot',
            '📌 Contoh: <prefix>addowner <nomor|reply>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
