/**
 * lockdown.js — TOTAL LOCKDOWN (khusus owner, per grup).
 *
 * Bedanya sama .bungkam / .mute:
 *   .mute <orang>   → cuma orang itu, pesannya dihapus (dmsg)
 *   .bungkam on     → semua orang (termasuk admin), pesannya dihapus (dmsg)
 *   .totallockdown  → grup dibikin READ-ONLY BENERAN:
 *       1. WA di-set announcement ON → NON-ADMIN ga bisa ngirim sama sekali dari
 *          HP-nya (tombol kirim ke-disable / error dari client WA-nya sendiri).
 *          Ini enforcement nyata, bukan bot ngapus-ngapus doang.
 *       2. ADMIN masih bisa ngirim (announcement ga ngeblokir admin) → pesannya
 *          DIHAPUS beneran (hapus-untuk-saya via app-state + revoke) terus
 *          DIBALES fake error: "ERR: cant send message. you are not a member"
 *          biar keliatan kayak gagal kirim padahal dia masih member.
 *       3. OWNER ga pernah kena (bebas kirim command buat matiin).
 *
 * Catatan jujur: WA ga nyediain cara bot maksa client orang lain nampilin error
 * "gagal kirim" — kirim pesan itu aksi lokal di HP mereka. Jadi buat admin yang
 * masih bisa kirim, yg dikerjain: pesannya ilang + dibales teks error itu.
 * Buat non-admin, announcement WA yg ngeblokir beneran.
 */
import { getGroup, updateGroup } from './groupfetch.js'
import { cleanId } from './lid-cache.js'
import { isBotItself } from './botself.js'
import { getOwnerLidSet } from './owner-store.js'
import { logError } from "./log.js"

export const DEFAULT_LOCK_ERR = 'ERR: cant send message. you are not a member'
const ERR_COOLDOWN_MS = 60_000
const errCooldown = new Map()   // `${jid}|${lid}` → timestamp terakhir kirim error

const ownerLids = () => getOwnerLidSet()

export function isLockdown(g) {
    return g?.TotalLockdown === true
}

export function lockErrText(g) {
    const t = String(g?.TotalLockdownMsg ?? '').trim()
    return t || DEFAULT_LOCK_ERR
}

export function resetLockdownCooldown() {
    errCooldown.clear()
}

/**
 * Nyalain / matiin lockdown + set announcement WA.
 * @returns {Promise<{ok:boolean, reason?:string, announcement?:boolean, prev?:boolean|null}>}
 */
export async function setLockdown(client, groupJid, on) {
    const g = getGroup(groupJid)
    if (!g) return { ok: false, reason: 'group-belum-ke-fetch' }

    if (on) {
        // simpan state announcement sebelumnya biar pas off bisa dibalikin
        let prev = g.TotalLockdownPrev
        if (typeof prev !== 'boolean') {
            try {
                const meta = await client.group.queryGroupMetadata(groupJid)
                prev = meta?.announce === true
            } catch { prev = false }
        }
        let announcement = true
        try {
            await client.group.setSetting(groupJid, 'announcement', true)
        } catch (err) {
            announcement = false
            logError('[lockdown] setSetting announcement GAGAL (bot bukan admin?):', err?.message ?? err)
        }
        updateGroup(groupJid, { TotalLockdown: true, TotalLockdownPrev: prev })
        logError('[lockdown] ON', JSON.stringify({ jid: groupJid, prev, announcement }))
        return { ok: true, announcement, prev }
    }

    const prev = g.TotalLockdownPrev === true
    let announcement = true
    try {
        await client.group.setSetting(groupJid, 'announcement', prev)
    } catch (err) {
        announcement = false
        logError('[lockdown] restore announcement GAGAL:', err?.message ?? err)
    }
    updateGroup(groupJid, { TotalLockdown: false, TotalLockdownPrev: null })
    logError('[lockdown] OFF', JSON.stringify({ jid: groupJid, restored: prev, announcement }))
    return { ok: true, announcement, prev }
}

/**
 * Dipanggil dispatch() buat tiap pesan GRUP. Kalau grup lagi lockdown dan
 * pengirimnya bukan owner/bot → hapus pesannya + kirim fake error.
 * @returns {null | {acted:'lockdown', lid:string, hapusUntukSaya:boolean, deleted:boolean, errorSent:boolean}}
 */
export async function handleLockdown(msg) {
    if (!msg?.isGroup || !msg?.from) return null
    if (msg.key?.fromMe === true) return null      // pesan bot sendiri
    if (msg.isOwner) return null                   // owner bebas

    const g = getGroup(msg.from)
    if (!g || g.TotalLockdown !== true) return null

    const id = String(msg.key?.id ?? '').trim()
    if (!id) return null

    const lid = cleanId(msg.senderLid || msg.senderBare || msg.sender || '')
    if (lid && ownerLids().has(lid)) return null            // owner (cadangan)
    if (lid && isBotItself(msg.client, lid)) return null    // bot ga pernah kena

    const author = msg.key?.participant ?? msg.sender ?? undefined
    const out = { acted: 'lockdown', lid, hapusUntukSaya: false, deleted: false, errorSent: false }

    // 1) HAPUS UNTUK SAYA (app-state mutation) — ga butuh admin
    if (typeof msg.client?.chat?.deleteMessageForMe === 'function') {
        try {
            const key = { chatJid: msg.from, id, fromMe: false }
            if (author) key.participantJid = author
            const ts = Number(msg.messageTimestamp) || undefined
            await msg.client.chat.deleteMessageForMe(key, {
                deleteMedia: true,
                ...(ts ? { messageTimestampMs: ts * 1000 } : {})
            })
            out.hapusUntukSaya = true
        } catch (err) {
            logError('[lockdown] hapus-untuk-saya GAGAL:', err?.message ?? err)
        }
    }

    // 2) REVOKE (hapus untuk semua) — jalan kalau bot admin / pesan sendiri
    try {
        const target = { remoteJid: msg.from, id, fromMe: false }
        if (author) target.participant = author
        await msg.client.message.send(msg.from, { type: 'revoke', target }, {})
        out.deleted = true
    } catch (err) {
        logError('[lockdown] revoke GAGAL:', err?.message ?? err)
    }

    // 3) fake error biar keliatan gagal kirim (throttle 60s per orang)
    out.errorSent = await kirimFakeError(msg, g, lid)

    logError('[lockdown] acted', JSON.stringify({ jid: msg.from, id, ...out }))
    return out
}

async function kirimFakeError(msg, g, lid) {
    const ck = `${msg.from}|${lid}`
    const now = Date.now()
    if (now - (errCooldown.get(ck) ?? 0) < ERR_COOLDOWN_MS) return false
    errCooldown.set(ck, now)
    try {
        await msg.client.message.send(msg.from, { conversation: lockErrText(g) }, {})
        return true
    } catch (err) {
        logError('[lockdown] kirim fake error GAGAL:', err?.message ?? err)
        return false
    }
}
