/**
 * botself.js — identitas BOT SENDIRI.
 *
 * Dipakai command bahaya (kick/warn/promote/demote) + anti-* biar BOT GA PERNAH
 * kena aksi ke dirinya sendiri. Sumber: config.json ConfigBot.Bot.PairingNumber
 * (+ client.user kalau ada), lalu dilengkapi lintas bentuk lid ↔ nomor lewat
 * lid-cache (nomor bot bisa jadi target berbentuk @lid dan sebaliknya).
 */
import { getConfig } from './session-config.js'
import { cleanId, numberToLid, lidToNumber } from './lid-cache.js'

/** Set semua id milik bot (digit doang, tanpa @lid/@s.whatsapp.net) */
export function botIds(client) {
    const out = new Set()
    const push = (v) => { const c = cleanId(v); if (c) out.add(c) }
    const cfg = getConfig()?.ConfigBot?.Bot ?? {}
    push(cfg.PairingNumber)
    push(cfg.Number)
    push(cfg.BotNumber)
    const creds = client?.user ?? client?.authState?.creds?.me ?? client?.me ?? {}
    push(creds.lid)
    push(creds.id)
    push(creds.jid)
    push(creds.number)
    push(creds.phoneNumber)
    const authCreds = client?.auth?.credentials ?? {}
    push(authCreds.meJid)
    push(authCreds.meLid)
    // lengkapi lintas bentuk: nomor → lid, lid → nomor
    for (const id of [...out]) {
        const lid = numberToLid(id)
        const num = lidToNumber(id)
        if (lid) out.add(cleanId(lid))
        if (num) out.add(cleanId(num))
    }
    return out
}

/** true kalau salah satu kandidat itu bot sendiri */
export function isBotItself(client, ...candidates) {
    const ids = botIds(client)
    for (const c of candidates) {
        const digits = cleanId(c)
        if (digits && ids.has(digits)) return true
    }
    return false
}

/**
 * true kalau BOT SENDIRI admin/superadmin di grup itu.
 * Dipakai antibug: hapus pesan ORANG LAIN di grup cuma bisa kalau bot admin.
 */
export async function isBotAdminIn(client, groupJid) {
    try {
        const meta = await client.group.queryGroupMetadata(groupJid)
        const ids = botIds(client)
        return (meta?.participants ?? []).some((p) => {
            if (!(p.isAdmin || p.isSuperAdmin)) return false
            const cand = [p.jid, p.id, p.lid].map(cleanId).filter(Boolean)
            return cand.some((c) => ids.has(c))
        })
    } catch {
        return false
    }
}
