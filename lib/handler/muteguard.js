/**
 * muteguard.js — hapus pesan orang yang dibungkam, PAKE dmsg (senyap).
 *
 * Sumber bungkam: database/group.json
 *   MuteLid: [ { lid, at, by } ]  → per orang (.mute <tag|reply|nomor>)
 *   BungkamAll: true              → SEMUA orang termasuk admin (.bungkam owner),
 *                                   KECUALI owner
 * Mesin hapus: client.dmsg(from, { target, asJid, fromMe }) — sama kayak
 * commands/owner/dmsg.js, jadi ga ada stub "pesan ini telah dihapus".
 *
 * YANG GA PERNAH KENA: pesan bot sendiri, owner, dan bot sendiri sebagai target.
 * Dipanggil dispatch() buat semua pesan grup (di atas gate command).
 */
import { getGroup } from './groupfetch.js'
import { cleanId } from './lid-cache.js'
import { isBotItself } from './botself.js'
import { getOwnerLidSet } from './owner-store.js'
import { logError } from "./log.js"

const ownerLids = () => getOwnerLidSet()

/**
 * @returns {null | {acted:'mute'|'bungkam-all', lid:string, target:string, ok:boolean}}
 */
export async function handleMuteGuard(msg) {
    if (!msg?.isGroup || !msg?.from) return null
    if (msg.isOwner) return null                     // owner kebal
    const id = String(msg.key?.id ?? '').trim()
    if (!id) return null

    const g = getGroup(msg.from)
    if (!g) return null

    // Kandidat identitas pengirim — `key.participant` WAJIB ikut. Dua celah yg
    // dulu bikin mute LOLOS (laporan owner 2026-10-22):
    //  1) pesan "gaya bot" / device-sent: key.fromMe=true tapi pelakunya tetap
    //     user yang dibungkam (parseMessage ngisi sender = bot sendiri);
    //  2) pesan EDIT: pelakunya user, tapi yang dihapus mustinya bubble ASLI.
    const kandidat = [msg.senderLid, msg.senderBare, msg.sender,
        msg.key?.participant, msg.key?.participantAlt, msg.key?.remoteJidAlt]
        .map((x) => cleanId(x ?? '')).filter(Boolean)

    if (kandidat.some((l) => ownerLids().has(l))) return null          // owner (cadangan)
    if (kandidat.some((l) => isBotItself(msg.client, l))) return null  // bot ga pernah dibungkam

    const mutedLid = kandidat.find((l) => Array.isArray(g.MuteLid)
        && g.MuteLid.some((e) => cleanId(typeof e === 'string' ? e : e?.lid) === l)) || ''
    const muted = !!mutedLid
    const all = g.BungkamAll === true

    // pesan BOT/owner SENDIRI (fromMe & bukan pelaku yang dibungkam) → jangan disentuh
    if (msg.key?.fromMe === true && !muted) return null
    if (!muted && !all) return null

    // Kalau ini stanza EDIT, bubble ASLI-nya juga harus dihapus — kalau nggak,
    // teks lama/resurrect muncul lagi di HP anggota (ini yg dipakai buat bobol).
    const targetIds = [id]
    const asli = String(msg.editTarget?.id ?? '').trim()
    if (asli && asli !== id) targetIds.push(asli)

    const dariSaya = msg.key?.fromMe === true
    const asJid = msg.key?.participant ?? msg.sender
    let ok = false
    const gagal = []
    for (const t of targetIds) {
        try {
            await msg.client.dmsg(msg.from, { target: t, asJid, fromMe: dariSaya })
            ok = true
        } catch (err) {
            gagal.push(t)
            logError('[muteguard] dmsg gagal', t, err?.message ?? err)
        }
    }
    const acted = muted ? 'mute' : 'bungkam-all'
    logError('[muteguard]', JSON.stringify({ acted, lid: mutedLid, target: id, targetIds, edited: !!msg.edited, ok, gagal }))
    return { acted, lid: mutedLid, target: id, targetIds, edited: !!msg.edited, ok }
}
