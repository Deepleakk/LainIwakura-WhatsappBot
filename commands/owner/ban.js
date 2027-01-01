import { banUser, findByNumber, resolveLidToNumber, isLidJid, cleanId, numberToLid, normalizeNomor } from '../../lib/handler/lid-cache.js'
import { upsertUser, getUser } from '../../lib/handler/fetchuser.js'
import { getOwnerNumbers } from '../../lib/handler/owner-store.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const normalize = (raw) => normalizeNomor(raw)

async function jidToNumber(msg, jid) {
    if (!isLidJid(jid)) return normalize(jid)
    return normalize(await resolveLidToNumber(msg.client, msg.from, jid))
}

async function resolveTarget(msg) {
    const rawArg = String(msg.args?.[0] ?? '').trim()
    if (rawArg && rawArg !== 'on' && rawArg !== 'off') {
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
        const args = (msg.args ?? []).map(a => String(a).toLowerCase().trim())
        const isOff = args.includes('off') || args.includes('unban')
        const status = !isOff

        const t = await resolveTarget(msg)
        if (!t) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Penggunaan: ${msg.prefix}ban <nomor | reply | tag> [on | off]\nContoh: ${msg.prefix}ban @user\nBuka ban: ${msg.prefix}ban @user off atau ${msg.prefix}unban @user`)
        }

        const owners = getOwnerNumbers()
        if (t.number && owners.includes(t.number)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Tidak bisa mem-ban owner bot!`)
        }

        const key = t.number || t.lid
        banUser(key, status)
        if (t.number) upsertUser(t.number, { Banned: status })

        const name = findByNumber(t.number)?.name || 'User'
        await msg.react(status ? '🚫' : '✅').catch(() => {})
        await msg.reply(status
            ? `🚫 *USER DI-BANNED*\nUser   : +${t.number || t.lid} (${name}, via ${t.source})\nStatus : Banned (Bot tidak menerima command dari user ini)\nJadibot: Tersinkronisasi`
            : `✅ *USER DI-UNBAN*\nUser   : +${t.number || t.lid} (${name}, via ${t.source})\nStatus : Normal (User dapat menggunakan bot kembali)`)
    } catch (err) {
        if (debugAktif()) logError('ban', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'ban', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ban'],
        Alias: ['banned', 'blockuser'],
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
            '\u2318 ban',
            '',
            '❓ Memblokir User Dari Bot',
            '📌 Contoh: <prefix>ban <nomor|reply>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
