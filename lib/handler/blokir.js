/**
 * blokir.js — blokir / buka blokir kontak + daftar blokir.
 *
 * KENAPA BIKIN SENDIRI: zapo-js cuma punya EVENT blocklist (client.event 'blocklist'
 * dari dirty protocol) — GA ada API buat NGIRIM blokir. Padahal di protokol WA
 * blokir itu IQ biasa:
 *   <iq type="set" xmlns="blocklist" to="s.whatsapp.net">
 *     <item jid="628xx@s.whatsapp.net" action="block"/>
 *   </iq>
 * (unblock = action="unblock"; daftar = type="get" + <item/> kosong)
 * zapo nyediain escape hatch `client.lowlevel.query(node)` → dipake di sini,
 * jadi GA perlu nge-patch node_modules (aman kalau zapo di-install ulang).
 *
 * Dipake antibug buat `ConfigBot.Settings.AntibugBlock` (blockOnBug versi
 * attachAntiBug.js RennZSync — di sana `sock.updateBlockStatus`, zapo ga punya).
 */
import { toUserJid, WA_XMLNS } from 'zapo-js'
import { cleanId, isPnJid, isLidJid, lidToNumber, resolveLidToNumber } from './lid-cache.js'
import { logError } from "./log.js"

const XMLNS_BLOCKLIST = WA_XMLNS?.BLOCKLIST ?? 'blocklist'
const S_WA = 's.whatsapp.net'

/** apa pun (lid / nomor / jid penuh) → jid PN `<nomor>@s.whatsapp.net` */
export function kePnJid(v) {
    const s = String(v ?? '').trim()
    if (!s) return ''
    if (isPnJid(s)) return toUserJid(s)
    if (isLidJid(s)) {
        const num = lidToNumber(s) || lidToNumber(cleanId(s))
        return num ? `${num}@${S_WA}` : ''
    }
    const num = cleanId(s)
    return num ? `${num}@${S_WA}` : ''
}

/**
 * Blokir (on=true) / buka blokir (on=false) satu jid.
 * @returns {Promise<{ok:boolean, jid:string, aksi:string, resp?:any}>}
 */
export async function blokir(client, jid, on = true) {
    const target = kePnJid(jid)
    if (!target) throw new Error(`jid ga bisa dijadiin PN: ${jid}`)
    if (!client?.lowlevel?.query) throw new Error('client.lowlevel.query ga ada (zapo versi lama?)')
    const node = {
        tag: 'iq',
        attrs: { xmlns: XMLNS_BLOCKLIST, to: S_WA, type: 'set' },
        content: [{ tag: 'item', attrs: { action: on ? 'block' : 'unblock', jid: target } }]
    }
    const resp = await client.lowlevel.query(node)
    logError('[blokir]', on ? 'BLOCK' : 'UNBLOCK', target, resp?.attrs?.type ?? 'ok')
    return { ok: true, jid: target, aksi: on ? 'block' : 'unblock', resp }
}

export const bukaBlokir = (client, jid) => blokir(client, jid, false)

/** daftar nomor yg diblokir akun ini */
export async function daftarBlokir(client) {
    if (!client?.lowlevel?.query) throw new Error('client.lowlevel.query ga ada')
    const node = {
        tag: 'iq',
        attrs: { xmlns: XMLNS_BLOCKLIST, to: S_WA, type: 'get' },
        content: [{ tag: 'item' }]
    }
    const resp = await client.lowlevel.query(node)
    const items = (resp?.content ?? []).filter((n) => n?.tag === 'item')
    return items.map((n) => n?.attrs?.jid).filter(Boolean)
}

/**
 * Blokir pengirim dari object msg (dipakai antibug). Lid → nomor lewat cache,
 * kalau blom ke-cache coba resolve dari metadata grup.
 * @returns {Promise<string|null>} jid PN yg diblokir, atau null
 */
export async function blokirDariMsg(msg, { on = true, groupJid = null } = {}) {
    if (!msg?.from) return null
    const kandidat = [msg.sender, msg.senderBare, msg.key?.participant, msg.senderLid].filter(Boolean)
    let pn = ''
    for (const c of kandidat) {
        pn = kePnJid(c)
        if (pn && isPnJid(pn)) break
        pn = ''
    }
    if (!pn) {
        const lid = kandidat.find((c) => isLidJid(String(c)))
        if (lid && typeof resolveLidToNumber === 'function') {
            const num = await resolveLidToNumber(msg.client, groupJid ?? msg.from, lid).catch(() => '')
            if (num) pn = `${cleanId(num)}@${S_WA}`
        }
    }
    if (!pn) return null
    await blokir(msg.client, pn, on)
    return pn
}
