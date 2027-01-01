import { cleanId, findByLid, isLidJid, numberToLid, resolveLidToNumber } from '../../lib/handler/lid-cache.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getConfig } from '../../lib/handler/session-config.js'

const pnJid = (num) => (num ? `${num}@s.whatsapp.net` : '')
const digits = (s) => String(s ?? '').replace(/[^0-9]/g, '')

async function idsFromJid(jid, msg) {
    if (isLidJid(jid)) {
        const lid = cleanId(jid)
        const hit = findByLid(lid)
        let number = hit?.number || ''
        if (!number && msg.from?.endsWith('@g.us')) {
            try {
                number = await resolveLidToNumber(msg.client, msg.from, jid)
            } catch {}
        }
        return { lid, number }
    }
    const number = cleanId(jid)
    return { number, lid: numberToLid(number) || '' }
}

function idsFromNumber(num) {
    return { number: num, lid: numberToLid(num) || '' }
}

function idsFromLid(lid) {
    const hit = findByLid(lid)
    return { lid, number: hit?.number || '' }
}

function susunId({ callerLid, jidGrup, target = '', info = '', newsletterId = '' }) {
    const kom = getConfig()?.ConfigBot?.community ?? {}
    const linkch = String(kom.linkch ?? '').trim()
    const nid = String(newsletterId || (linkch ? kom.newsletterId ?? '' : '')).trim()

    const barisCopy = [
        `lid user: ${callerLid || '-'}`,
        `jid group: ${jidGrup || '-'}`,
        ...(nid ? [`newsletter id: ${nid}`] : [])
    ]

    const tampil = [
        '🪪 ID',
        ...barisCopy,
        ...(target && target !== jidGrup ? [`target: ${target}`] : []),
        ...(info ? [`info: ${info}`] : [])
    ]

    return { tampil: tampil.join('\n'), copy: barisCopy.join('\n') }
}

async function kirimId(msg, isi, helper) {
    const { tampil, copy } = isi
    try {
        await msg.client.message.send(msg.from, {
            interactiveMessage: {
                body: { text: tampil },
                footer: { text: helper.copyHint },
                nativeFlowMessage: {
                    messageVersion: 1,
                    buttons: [{
                        name: 'cta_copy',
                        buttonParamsJson: JSON.stringify({
                            display_text: 'Copy ID',
                            id: 'copy_id',
                            copy_code: copy
                        })
                    }]
                }
            }
        }, msg.opsiReply())
    } catch (err) {
        if (debugAktif()) logError('id-copy', err)
        await msg.reply(`${tampil}\n\n${copy}`)
    }
}

async function tampilkanTarget(msg, ids, { callerLid, jidGrup }, helper) {
    const target = ids.lid ? `${ids.lid}@lid` : pnJid(ids.number)
    const info = [ids.lid ? `lid ${ids.lid}` : '', ids.number ? `pn ${ids.number}` : ''].filter(Boolean).join(' · ')
    await kirimId(msg, susunId({ callerLid, jidGrup, target, info }), helper)
    await msg.react('✅').catch(() => {})
}

async function tanpaArgumen(msg, konteks, helper) {
    const { callerLid, jidGrup } = konteks

    if (msg.quoted) {
        const ids = await idsFromJid(msg.quoted.sender || msg.quoted.key?.participant || '', msg)
        await tampilkanTarget(msg, ids, konteks, helper)
        return
    }

    if (msg.from?.endsWith('@g.us')) {
        const meta = await msg.client.group.queryGroupMetadata(msg.from).catch(() => null)
        const info = meta
            ? `${meta.subject ?? '-'} · ${meta.size ?? meta.participants?.length ?? '?'} Member · Mode ${meta.addressingMode ?? '?'}`
            : ''
        await kirimId(msg, susunId({ callerLid, jidGrup, info }), helper)
    } else {
        await kirimId(msg, susunId({ callerLid, jidGrup, info: 'Chat Pribadi' }), helper)
    }
    await msg.react('✅').catch(() => {})
}

async function prosesLink(msg, raw, konteks, helper) {
    const { callerLid, jidGrup } = konteks
    const u = new URL(raw.startsWith('http') ? raw : `https://${raw}`)
    const host = u.hostname.replace(/^www\./i, '')
    const seg = u.pathname.split('/').filter(Boolean)

    if (host === 'chat.whatsapp.com' && seg[0]) {
        const info = await msg.client.group.queryGroupInviteInfo(seg[0])
        await kirimId(msg, susunId({
            callerLid,
            jidGrup,
            target: info.jid,
            info: `${info.subject ?? '-'} · ${info.size ?? '?'} Member · Mode ${info.addressingMode ?? '?'}`
        }), helper)
        await msg.react('✅').catch(() => {})
        return
    }

    if (host === 'whatsapp.com' && seg[0] === 'channel' && seg[1]) {
        const meta = await msg.client.newsletter.fetchByInvite(seg[1])
        await kirimId(msg, susunId({
            callerLid,
            jidGrup,
            target: meta.jid,
            newsletterId: meta.jid,
            info: [meta.name ?? '-', meta.handle ? `@${meta.handle}` : ''].filter(Boolean).join(' · ')
        }), helper)
        await msg.react('✅').catch(() => {})
        return
    }

    await msg.react('❌').catch(() => {})
    return msg.reply(helper.linkSalah.join('\n'))
}

async function prosesTargetUser(msg, raw, konteks, helper) {
    const mentioned = (msg.message?.extendedTextMessage?.contextInfo?.mentionedJid ?? [])[0]
    const d = digits(raw)
    let ids
    if (mentioned) {
        ids = await idsFromJid(mentioned, msg)
    } else if (d) {
        ids = d.length >= 14 ? idsFromLid(d) : idsFromNumber(d)
    } else {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }
    await tampilkanTarget(msg, ids, konteks, helper)
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const raw = (msg.args?.[0] ?? '').trim()
        const konteks = {
            callerLid: msg.senderLid || numberToLid(msg.senderNumber) || '',
            jidGrup: msg.from
        }

        if (!raw) return await tanpaArgumen(msg, konteks, helper)

        if (/^(https?:\/\/)?(www\.)?(chat\.whatsapp\.com|whatsapp\.com)\//i.test(raw)) {
            return await prosesLink(msg, raw, konteks, helper)
        }

        return await prosesTargetUser(msg, raw, konteks, helper)
    } catch (err) {
        if (debugAktif()) logError('id', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'id', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['id'],
        Alias: ['jid', 'lid'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕚𝕕', '', '❓ Menampilkan ID Pengguna, Grup, Atau Channel.', '❓ Contoh: ⌘ ID, ⌘ ID Tautan Grup, ⌘ ID Tag, ⌘ ID Nomor'],
        copyHint: 'Ketuk Tombol Untuk Menyalin ID',
        linkSalah: ['⚠️ Tautan Tidak Dikenali!', 'Contoh: ⌘ ID https://chat.whatsapp.com/XXXX'],
        proses: ['⏳ Sedang Mengambil ID, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}