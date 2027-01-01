import { upsertUser, getUser } from '../../lib/handler/fetchuser.js'
import { resolveLidToNumber, isLidJid, findByNumber, cleanId, normalizeNomor } from '../../lib/handler/lid-cache.js'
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
    if (quoted) { const n = await jidToNumber(msg, quoted); if (n) return { number: n, source: 'reply' } }
    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
    if (mentioned) { const n = await jidToNumber(msg, mentioned); if (n) return { number: n, source: 'tag' } }
    return null
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const args = (msg.args ?? []).slice()
        const targetFromArg0 = args[0] && /^[@+]?\d/.test(args[0]) && args[0].replace(/[^0-9]/g, '').length >= 8
        const amountRaw = targetFromArg0 ? args[1] : args.find(a => /^\d+$/.test(a))
        let amount = amountRaw !== undefined ? parseInt(amountRaw, 10) : 0
        if (!Number.isFinite(amount) || amount <= 0) amount = 1000

        const t = await resolveTarget(msg)
        if (!t) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Penggunaan: ${msg.prefix}deltoken <nomor | reply | tag> [jumlah]\nDefault -1000`)
        }
        const cur = Number(getUser(t.number)?.Token ?? 0)
        const next = Math.max(0, cur - amount)
        upsertUser(t.number, { Token: next })
        await msg.react('✅').catch(() => {})
        await msg.reply(`✅ Token -${amount}:\n+${t.number} (${findByNumber(t.number)?.name || 'User'}, via ${t.source})\n${cur} → *${next}*`)
    } catch (err) {
        if (debugAktif()) logError('deltoken', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'deltoken', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0, Name: ['deltoken'], Alias: ['removetoken', 'kurangitoken'],
        Category: ['owner'], Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 deltoken',
            '',
            '❓ Mengurangi Token User',
            '📌 Contoh: <prefix>deltoken <nomor|reply> <jumlah>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
