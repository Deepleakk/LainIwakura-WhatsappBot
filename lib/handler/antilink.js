/**
 * antilink.js — hapus pesan berisi LINK sesuai setelan grup + penalty warn.
 *
 * Setelan: database/group.json → `anti.link` (array, bisa 2 kategori):
 *   []            → mati
 *   ['all']       → SEMUA link
 *   ['whatsapp']  → link WhatsApp (chat.whatsapp.com / wa.me / channel)
 *   ['medsos']    → link media sosial (IG, FB, TikTok, X, YouTube, Telegram, dll)
 *   ['whatsapp','medsos'] → dua-duanya
 *
 * Aksi: pesan DIHAPUS lewat revoke biasa (BUKAN dmsg — owner 2026-12-16) lalu
 * pelaku kena penalty warn sesuai `anti.warn` (`-warn:<n>`, 0 = tanpa penalty).
 * Admin grup dikecualikan kalau `Admingetwarned` false (aturan yang sama dengan
 * anti-dmsg/anti-fmsg). Owner selalu kebal.
 */
import { getGroup, isGroupAdmin } from './groupfetch.js'
import { adminProtected } from './warnstore.js'
import { cleanId } from './lid-cache.js'
import { hapusPesanBiasa } from '../function/hapus-pesan.js'
import { terapkanWarnAnti, penaltyAnti } from './anti-warn.js'

/** URL http(s)/www atau domain telanjang (mis. chat.whatsapp.com/abc) */
const RE_URL = /(?:https?:\/\/|www\.)[^\s<>"']+|(?<![\w@./-])(?:[a-z0-9][a-z0-9-]*\.)+(?:com|net|org|id|io|me|gg|ly|co|tv|xyz|link|site|online|app|dev|info|biz|ru|in|us|uk|my|sg)(?:\/[^\s<>"']*)?/gi

const RE_WHATSAPP = /(?:chat\.whatsapp\.com|wa\.me|api\.whatsapp\.com|whatsapp\.com|whatsapp\.net)/i
const MEDSOS = [
    'instagram.com', 'instagr.am', 'facebook.com', 'fb.com', 'fb.me', 'm.facebook.com',
    'tiktok.com', 'vt.tiktok.com', 'twitter.com', 'x.com', 't.co',
    'youtube.com', 'youtu.be', 'youtube-nocookie.com',
    'telegram.me', 't.me', 'telegram.org', 'discord.gg', 'discord.com',
    'snapchat.com', 'linkedin.com', 'threads.net', 'threads.com',
    'pinterest.com', 'pin.it', 'reddit.com', 'twitch.tv', 'vk.com',
    'line.me', 'weibo.com', 'tumblr.com', 'medium.com'
]

/** kategori link dari satu URL (whatsapp / medsos / lain) */
export function kategoriLink(url) {
    const u = String(url ?? '').toLowerCase()
    if (RE_WHATSAPP.test(u)) return 'whatsapp'
    if (MEDSOS.some((d) => u.includes(d))) return 'medsos'
    return 'lain'
}

/** ambil semua link dari teks + kategorinya */
export function cariLink(teks) {
    const s = String(teks ?? '')
    const urls = s.match(RE_URL) ?? []
    return urls.map((u) => ({ url: u, kategori: kategoriLink(u) }))
}

/** setelan grup mengizinkan penghapusan link ini? */
export function cocokSetelan(linkList, links) {
    const list = (Array.isArray(linkList) ? linkList : []).map((x) => String(x).toLowerCase())
    if (!list.length || !links.length) return false
    if (list.includes('all')) return true
    return links.some((l) => list.includes(l.kategori))
}

async function kirim(msg, teks) {
    try { await msg.client.message.send(msg.from, { conversation: teks }) } catch { /* noop */ }
}

/**
 * Cek & tindak pesan link. Return true kalau pesan DITANGANI (dihapus),
 * jadi dispatch berhenti memproses pesan itu.
 */
export async function handleAntiLink(msg) {
    if (!msg?.isGroup || msg.isCmd) return false       // command (mis. .ssweb URL) ga ikut dihapus
    const g = getGroup(msg.from)
    if (!g) return false
    const list = g.anti?.link
    if (!Array.isArray(list) || !list.length) return false

    const links = cariLink(msg.body ?? msg.text ?? '')
    if (!links.length) return false
    if (!cocokSetelan(list, links)) return false

    if (msg.isOwner) return false                       // owner kebal, pesan tetap diproses

    let isAdm = false
    try { isAdm = await isGroupAdmin(msg.client, msg.from, msg.senderLid, msg.senderBare) } catch { /* anggap bukan admin */ }
    if (adminProtected(g, isAdm)) return false          // admin bebas (Admingetwarned false)

    const lid = cleanId(msg.senderLid || msg.senderBare || msg.sender || '')
    if (!lid) return false

    // BOT BUKAN ADMIN: hapus nggak bakal jalan → kabarin pelaku + semua admin
    // (format persis yang diminta owner 2026-12-14).
    const { botAdminDi, kabarBotBukanAdmin } = await import('./botadmin.js')
    const statusAdmin = await botAdminDi(msg.client, msg.from)
    if (statusAdmin === false) {
        await kabarBotBukanAdmin(msg, { judul: 'Link', kata: 'link' })
        return true
    }

    const dihapus = await hapusPesanBiasa(msg)
    const w = await terapkanWarnAnti(msg, { lid, penalty: penaltyAnti(g.anti?.warn, 1), alasan: 'anti-link' })

    await kirim(msg,
        `⚠️ *Link Detected*\n` +
        `Pesan dari @${lid} sudah di hapus karena mengandung link` +
        (dihapus ? '' : '\n_(hapus otomatis gagal — cek admin bot)_') +
        (w.dilewati ? '' : `\n${w.teks}`))
    return true
}

export default { handleAntiLink, cariLink, kategoriLink, cocokSetelan }
