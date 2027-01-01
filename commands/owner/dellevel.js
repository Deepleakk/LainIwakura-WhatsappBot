import { delLevel, findByNumber, resolveLidToNumber, isLidJid, cleanId, numberToLid, normalizeNomor } from '../../lib/handler/lid-cache.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const normalize = (raw) => normalizeNomor(raw)

async function jidToNumber(msg, jid) {
    if (!isLidJid(jid)) return normalize(jid)
    return normalize(await resolveLidToNumber(msg.client, msg.from, jid))
}

async function resolveTarget(msg) {
    const args = (msg.args ?? []).slice()
    const rawArg = String(args[0] ?? '').trim()
    if (rawArg) {
        const digits = rawArg.replace(/[^0-9]/g, '')
        if (digits.length >= 8) {
            if (digits.length >= 14) {
                const n = await resolveLidToNumber(msg.client, msg.from, digits + '@lid')
                return { number: normalize(n), lid: digits, source: 'tag' }
            }
            return { number: normalize(rawArg), lid: numberToLid(normalize(rawArg)) || '', source: 'nomor' }
        }
    }
    const quoted = msg.quoted?.sender
    if (quoted) {
        const n = await jidToNumber(msg, quoted)
        const lid = isLidJid(quoted) ? cleanId(quoted) : (numberToLid(n) || '')
        if (n || lid) return { number: n, lid, source: 'reply' }
    }
    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
    if (mentioned) {
        const n = await jidToNumber(msg, mentioned)
        const lid = isLidJid(mentioned) ? cleanId(mentioned) : (numberToLid(n) || '')
        if (n || lid) return { number: n, lid, source: 'tag' }
    }
    return null
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const args = (msg.args ?? []).slice()
        const targetFromArg0 = args[0] && /^[@+]?\d/.test(args[0]) && args[0].replace(/[^0-9]/g, '').length >= 8
        const amountRaw = targetFromArg0 ? args[1] : args.find(a => /^\d+$/.test(a))
        let amount = amountRaw !== undefined ? parseInt(amountRaw, 10) : 0
        if (!Number.isFinite(amount) || amount <= 0) amount = 1

        const t = await resolveTarget(msg)
        if (!t) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Penggunaan: ${msg.prefix}dellevel <nomor | reply | tag> [jumlah]\nContoh: ${msg.prefix}dellevel @user 2\nDefault: -1 level`)
        }

        const key = t.number || t.lid
        const res = delLevel(key, amount)
        const name = findByNumber(t.number)?.name || 'User'

        await msg.react('✅').catch(() => {})
        await msg.reply(`⭐ *Level Dikurangi (-${amount})*:\nUser : +${t.number || t.lid} (${name}, via ${t.source})\nLevel: ${res.prev} → *${res.level}*\nEXP  : ${res.exp}`)
    } catch (err) {
        if (debugAktif()) logError('dellevel', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'dellevel', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['dellevel'],
        Alias: ['sublevel', 'kurangilevel', 'removelevel'],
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
            '\u2318 dellevel',
            '',
            '❓ Mengurangi Level User',
            '📌 Contoh: <prefix>dellevel <nomor|reply> <jumlah>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
