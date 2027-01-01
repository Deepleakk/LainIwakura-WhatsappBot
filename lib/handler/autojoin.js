/**
 * autojoin.js — auto-follow saluran/newsletter WA.
 * Dipakai bot utama (socket.js) DAN jadibot (jadibot-manager.js).
 *
 * Tiap channel bisa berupa KODE UNDANGAN (0029...) atau JID (xxxx@newsletter).
 * Sebelum follow, cek viewerRole dulu — kalo udah SUBSCRIBER/ADMIN/OWNER
 * langsung skip (ga follow ulang, ga error).
 */

import { logBox } from './log.js'

// channel yang mau diikut. Kode undangan (fetchByInvite) atau JID (fetch).
export const AUTOJOIN_CHANNELS = [
    // Saluran lama (undangan 0029…) DIHAPUS 2026-12-14 — owner bilang udah basi.
    // Yang dipakai sekarang: newsletter baru (semuanya JID langsung).
    '120363425483651888@newsletter',
    '120363429039851481@newsletter',
    '120363410269435067@newsletter',
    '120363418643907268@newsletter'
]

const isJid = (ref) => /@newsletter$/i.test(String(ref || ''))

// resolve channel (kode undangan / JID) → metadata + viewerRole
async function resolveChannel(client, ref) {
    return isJid(ref) ? client.newsletter.fetch(ref) : client.newsletter.fetchByInvite(ref)
}

// udah join kalo viewerRole salah satu role member (bukan GUEST/undefined)
const alreadyJoined = (role) => ['SUBSCRIBER', 'ADMIN', 'OWNER'].includes(String(role || '').toUpperCase())

/** follow semua channel yang BELUM diikat. return ringkasan. */
export async function autojoinChannels(client, { label = 'Auto Join' } = {}) {
    for (const ref of AUTOJOIN_CHANNELS) {
        try {
            const meta = await resolveChannel(client, ref)
            const jid = meta?.jid || (isJid(ref) ? ref : '')
            if (!jid) { logBox('Warning', [`${label}: ${ref} — JID ga ketemu`]); continue }
            if (alreadyJoined(meta?.viewerRole)) {
                logBox(label, [`${meta.name ?? jid} — udah join, skip`])
                continue
            }
            await client.newsletter.follow(jid)
            logBox(label, [`${meta.name ?? jid} (${jid})`])
        } catch (err) {
            // udah follow / link mati → ga fatal, jangan ganggu koneksi
            logBox('Warning', [`${label} ${ref}: ${err.message}`])
        }
    }
}
