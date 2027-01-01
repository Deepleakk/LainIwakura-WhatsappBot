
import { cleanId, isLidJid, isPnJid, lidToNumber, numberToLid } from '../../lib/handler/lid-cache.js'
import { getGroupParticipants } from '../../lib/handler/groupfetch.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

const digits = (v) => cleanId(v)

function toNumber(jid) {
    const s = String(jid ?? '')
    const d = digits(s)
    if (!d) return ''
    if (isLidJid(s)) return lidToNumber(d) || ''
    return d
}

function sameJid(a, b) {
    const x = digits(a), y = digits(b)
    if (!x || !y) return false
    if (x === y) return true
    const xn = toNumber(a), yn = toNumber(b)
    if (xn && yn && xn === yn) return true
    const xl = numberToLid(x), yl = numberToLid(y)
    return !!(xl && yl && xl === yl)
}

function partIds(p) {
    return [p?.jid, p?.id, p?.lid, p?.phoneNumber, p?.number, p?.participantAlt]
        .map(digits)
        .filter(Boolean)
}

function findPart(parts, jid) {
    const d = digits(jid)
    if (!d) return null
    let hit = (parts ?? []).find((p) => partIds(p).includes(d))
    if (hit) return hit
    const n = lidToNumber(d) || numberToLid(d) || ''
    if (n) hit = (parts ?? []).find((p) => partIds(p).includes(n))
    return hit ?? null
}

const isAdminPart = (p) => !!(p && (p.isAdmin || p.isSuperAdmin))

async function lookupTarget(client, id) {
    let rec = null
    try { rec = (await client?.stores?.messages?.getById?.(id)) ?? null } catch { rec = null }
    return {
        fromMe: rec?.fromMe === true,
        author: rec?.participantJid ?? rec?.senderJid ?? '',
        found: !!rec
    }
}

async function run(msg, helper) {
    const client = msg.client
    const meJid = digits(client?.auth?.credentials?.meJid ?? '')
    const meLid = digits(client?.auth?.credentials?.meLid ?? '')
    const senderJid = msg.senderLid || msg.senderBare || msg.sender || ''

    let targetId = ''
    let targetFromMe = false
    let targetAuthor = ''

    if (msg.quoted?.id) {
        targetId = String(msg.quoted.id)
        targetFromMe = msg.quoted.key?.fromMe === true
        targetAuthor = msg.quoted.sender || msg.quoted.key?.participant || ''
    } else {
        targetId = String(msg.args?.[0] ?? '').trim()
        if (!targetId) {
            return msg.reply(`contoh: ${msg.prefix}delete <reply pesan | id>`)
        }
        const rec = await lookupTarget(client, targetId)
        targetFromMe = rec.fromMe
        targetAuthor = rec.author
    }

    const isBotMsg = targetFromMe || sameJid(targetAuthor, meJid) || sameJid(targetAuthor, meLid)

    const isOwnMsg = !!targetAuthor && sameJid(targetAuthor, senderJid)

    let reason = ''
    if (isBotMsg) {
        reason = 'pesan bot'
    } else if (isOwnMsg) {
        reason = 'pesan kamu sendiri'
    } else {
        const parts = await getGroupParticipants(client, msg.from)
        const botIsAdmin = isAdminPart(findPart(parts, meLid)) || isAdminPart(findPart(parts, meJid))
        const requesterIsAdmin = msg.isAdmin === true || isAdminPart(findPart(parts, senderJid))

        if (!requesterIsAdmin) {
            await msg.react('❌').catch(() => {})
            return msg.reply(
                'Hanya Admin grup yang bisa hapus pesan orang lain' +
                (botIsAdmin ? '' : ' · bot juga belum admin, promote dulu')
            ).catch(() => {})
        }
        reason = 'pesan orang lain (kamu admin)'
        if (!botIsAdmin) reason += ' · bot belum admin'
    }

    try {
        await msg.react('⏳').catch(() => {})
        const fromMeFlag = isBotMsg ? true : targetFromMe
        const target = { remoteJid: msg.from, id: targetId, fromMe: fromMeFlag }
        if (!fromMeFlag && targetAuthor) target.participant = targetAuthor

        const sent = await client.message.send(msg.from, { type: 'revoke', target }, {})
        try {
            logError('[revoke] delete ' + JSON.stringify({
                to: msg.from, target, reason, ack: sent?.ack ?? sent?.status
            }))
        } catch { }

        await msg.react('✅').catch(() => {})
        return msg.reply(`✅ pesan dihapus · ${reason}`).catch(() => {})
    } catch (err) {
        logError('delete', err)
        await msg.react('❌').catch(() => {})
        const hint = /not.?admin|forbidden|401|403|unauthorized/i.test(String(err?.message ?? ''))
            ? '\nBot harus jadi admin grup buat hapus pesan orang lain.'
            : ''
        return msg.reply(balasError(msg, 'delete', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['delete'],
        Alias: ['del', 'hapus'],
        Category: ['group'],
        Owner: false,
        Admin: false,
        BotAdmin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 delete',
            '',
            '\u2753 Gunakan ;;delete Untuk Menghapus Pesan Yang Di-Reply'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
