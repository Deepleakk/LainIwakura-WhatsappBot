import { getGroup, isGroupAdmin } from './groupfetch.js'
import { cleanId } from './lid-cache.js'
import { adminProtected } from './warnstore.js'
import { hapusPesanBiasa } from '../function/hapus-pesan.js'
import { terapkanWarnAnti, penaltyAnti } from './anti-warn.js'
import { isBotItself } from './botself.js'

function punyaTagStatus(msg) {
    const m = msg?.message ?? msg?.rawMessage ?? {}
    if (m.groupStatusMentionMessage || m.statusMentionMessage) return true
    for (const v of Object.values(m)) {
        if (!v || typeof v !== 'object') continue
        const ci = v.contextInfo
        if (ci && (Array.isArray(ci.groupMentions) && ci.groupMentions.some((g) => g?.groupJid === msg.from))) return true
        if (ci && Array.isArray(ci.statusMentions) && ci.statusMentions.includes(msg.from)) return true
    }
    if (msg?.event?.message?.groupStatusMentionMessage) return true
    return false
}

export async function handleAntiTagSw(msg) {
    if (!msg?.isGroup || msg.isOwner || msg.fromMe) return false
    if (isBotItself(msg.client, msg.senderBare, msg.senderLid)) return false
    const g = getGroup(msg.from)
    if (!g?.antitagsw?.on) return false
    if (!punyaTagStatus(msg)) return false

    let isAdm = false
    try { isAdm = await isGroupAdmin(msg.client, msg.from, msg.senderLid, msg.senderBare) } catch {}
    if (adminProtected(g, isAdm)) return false

    await hapusPesanBiasa(msg.client, msg.key).catch(() => {})
    const warn = penaltyAnti(g.antitagsw.warn, 1)
    if (warn > 0) {
        await terapkanWarnAnti(msg, { alasan: 'Tag Status Grup (antitagsw)', jumlah: warn }).catch(() => {})
    } else {
        await msg.client.message.send(msg.from, {
            extendedTextMessage: {
                text: `⚠️ @${cleanId(msg.senderLid || msg.senderBare)} Dilarang Tag Grup Di Status (antitagsw)!`,
                contextInfo: { mentionedJid: [msg.sender] }
            }
        }).catch(() => {})
    }
    return true
}
