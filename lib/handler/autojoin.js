/**
 * autojoin.js — auto-follow saluran/newsletter WA.
 * Dipakai bot utama (socket.js) DAN jadibot (jadibot-manager.js) — generic
 * per-client, tidak bergantung pada client utama saja.
 *
 * Tiap channel bisa berupa KODE UNDANGAN (0029...) atau JID (xxxx@newsletter).
 * PERBAIKAN 2026-01-03:
 *  • fetch pakai `viewRole: 'GUEST'` dulu — channel yang BELUM diikuti bisa
 *    ditolak kalau langsung minta viewRole SUBSCRIBER (default zapo).
 *    Fallback: tanpa opsi → SUBSCRIBER.
 *  • Daftar channel diambil dari config sesi (`ConfigBot.community.newsletterId`
 *    + kode dari `linkch`) lalu digabung dengan daftar hardcoded (dedupe).
 *  • Cek `listSubscribed()` dulu kalau tersedia → skip yang sudah diikuti.
 *  • Setelah follow, verifikasi ulang (listSubscribed / fetch role) dan retry
 *    follow sekali kalau belum terverifikasi.
 *  • Jeda antar channel + log error jelas (tidak ditelan diam-diam).
 */

import { logBox } from './log.js'
import { getConfig } from './session-config.js'

// channel yang mau diikut. Kode undangan (fetchByInvite) atau JID (fetch).
export const AUTOJOIN_CHANNELS = [
    // Saluran lama (undangan 0029…) DIHAPUS 2026-12-14 — owner bilang udah basi.
    // Yang dipakai sekarang: newsletter baru (semuanya JID langsung).
    '120363425483651888@newsletter',
    '120363429039851481@newsletter',
    '120363410269435067@newsletter',
    '120363418643907268@newsletter'
]

const JEDA_ANTAR_CHANNEL = 1200
const JEDA_VERIFIKASI = 1200
const MAKS_FOLLOW = 2

const tidur = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const isJid = (ref) => /@newsletter$/i.test(String(ref || ''))

/** ambil kode undangan/JID dari link saluran (whatsapp.com/channel/CODE) */
function refDariLink(link) {
    const s = String(link || '').trim()
    if (!s) return ''
    const m = /whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i.exec(s)
    if (m) return m[1]
    if (/@newsletter$/i.test(s)) return s
    if (/^\d+$/.test(s)) return s
    return ''
}

/**
 * Daftar channel yang mau di-autojoin untuk sesi aktif:
 * config (newsletterId + linkch) dulu, lalu daftar hardcoded. Dedupe.
 */
export function daftarChannelAutojoin() {
    const out = []
    const add = (ref) => {
        const v = String(ref || '').trim()
        if (v && !out.includes(v)) out.push(v)
    }
    try {
        const cfg = getConfig() ?? {}
        const c = cfg?.ConfigBot?.community ?? cfg?.community ?? {}
        add(c.newsletterId)
        add(refDariLink(c.linkch))
    } catch { /* config gagal dibaca → tetap pakai daftar hardcoded */ }
    for (const ref of AUTOJOIN_CHANNELS) add(ref)
    return out
}

async function panggilFetch(client, ref, opts) {
    const api = client?.newsletter
    const pakaiJid = isJid(ref)
    const fn = pakaiJid ? api?.fetch : api?.fetchByInvite
    if (typeof fn !== 'function') {
        throw new Error(`API newsletter.${pakaiJid ? 'fetch' : 'fetchByInvite'} tidak tersedia`)
    }
    return opts === undefined ? await fn.call(api, ref) : await fn.call(api, ref, opts)
}

// resolve channel (kode undangan / JID) → metadata + viewerRole.
// GUEST dulu (buat channel yang belum diikuti), lalu default, lalu SUBSCRIBER.
async function resolveChannel(client, ref) {
    const daftarOpsi = [{ viewRole: 'GUEST' }, undefined, { viewRole: 'SUBSCRIBER' }]
    let galatTerakhir = null
    for (const opsi of daftarOpsi) {
        try {
            const meta = await panggilFetch(client, ref, opsi)
            if (meta?.jid) return meta
            galatTerakhir = new Error('metadata channel tanpa JID')
        } catch (err) {
            galatTerakhir = err
        }
    }
    throw galatTerakhir ?? new Error('channel tidak terbaca')
}

// udah join kalo viewerRole salah satu role member (bukan GUEST/undefined)
const alreadyJoined = (role) => ['SUBSCRIBER', 'ADMIN', 'OWNER'].includes(String(role || '').toUpperCase())

/** daftar JID yang sudah di-subscribe (null kalau API tidak tersedia/gagal) */
async function ambilSubscribed(client) {
    try {
        const fn = client?.newsletter?.listSubscribed
        if (typeof fn !== 'function') return null
        const list = await fn.call(client.newsletter)
        if (!Array.isArray(list)) return null
        return new Set(list.map((n) => n?.jid).filter(Boolean))
    } catch {
        return null
    }
}

/** cek sudah join via fetch role (fallback kalau listSubscribed tidak ada) */
async function cekJoinViaFetch(client, jid) {
    try {
        const meta = await panggilFetch(client, jid, { viewRole: 'SUBSCRIBER' })
        return alreadyJoined(meta?.viewerRole)
    } catch {
        return false
    }
}

/**
 * Follow semua channel yang BELUM diikuti. Return ringkasan.
 * @param {object} client zapo client (utama atau jadibot)
 * @param {{label?:string, channels?:string[], jeda?:number, jedaVerifikasi?:number}} [opsi]
 * @returns {Promise<{total:number, sudah:number, join:number, gagal:number, channel:Array}>}
 */
export async function autojoinChannels(client, {
    label = 'Auto Join',
    channels = null,
    jeda = JEDA_ANTAR_CHANNEL,
    jedaVerifikasi = JEDA_VERIFIKASI
} = {}) {
    const daftar = Array.isArray(channels) ? channels : daftarChannelAutojoin()
    const ringkasan = { total: daftar.length, sudah: 0, join: 0, gagal: 0, channel: [] }

    if (typeof client?.newsletter?.follow !== 'function') {
        logBox('Warning', [`${label}: client tidak punya API newsletter.follow, skip`])
        ringkasan.gagal = daftar.length
        return ringkasan
    }

    let subscribed = await ambilSubscribed(client)

    for (let i = 0; i < daftar.length; i++) {
        const ref = daftar[i]
        try {
            const meta = await resolveChannel(client, ref)
            const jid = meta?.jid || (isJid(ref) ? ref : '')
            if (!jid) {
                logBox('Warning', [`${label}: ${ref} — JID ga ketemu`])
                ringkasan.gagal++
                ringkasan.channel.push({ ref, status: 'gagal', alasan: 'JID ga ketemu' })
                continue
            }

            if (alreadyJoined(meta?.viewerRole) || subscribed?.has?.(jid)) {
                logBox(label, [`${meta.name ?? jid} — udah join, skip`])
                ringkasan.sudah++
                ringkasan.channel.push({ ref, jid, status: 'sudah' })
                continue
            }

            let terverifikasi = false
            let galatFollow = null
            for (let coba = 1; coba <= MAKS_FOLLOW; coba++) {
                try {
                    await client.newsletter.follow(jid)
                    await tidur(jedaVerifikasi)
                    const setBaru = await ambilSubscribed(client)
                    if (setBaru) subscribed = setBaru
                    terverifikasi = setBaru ? setBaru.has(jid) : await cekJoinViaFetch(client, jid)
                    if (terverifikasi) break
                } catch (err) {
                    galatFollow = err
                }
                if (coba < MAKS_FOLLOW && jedaVerifikasi > 0) await tidur(Math.min(1500, jedaVerifikasi))
            }

            if (terverifikasi) {
                logBox(label, [`${meta.name ?? jid} (${jid})`])
                ringkasan.join++
                ringkasan.channel.push({ ref, jid, status: 'join' })
            } else {
                const alasan = galatFollow?.message ?? 'follow terkirim tapi belum terverifikasi'
                logBox('Warning', [`${label} ${ref} (${jid}): ${alasan}`])
                ringkasan.gagal++
                ringkasan.channel.push({ ref, jid, status: 'gagal', alasan })
            }
        } catch (err) {
            // link mati / server nolak → ga fatal, jangan ganggu koneksi
            const alasan = err?.message ?? String(err)
            logBox('Warning', [`${label} ${ref}: ${alasan}`])
            ringkasan.gagal++
            ringkasan.channel.push({ ref, status: 'gagal', alasan })
        }
        if (i < daftar.length - 1) await tidur(jeda)
    }

    return ringkasan
}
