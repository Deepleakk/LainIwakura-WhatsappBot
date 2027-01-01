import { getGroup, getAllGroups, updateGroup } from './groupfetch.js'
import { parseDurasiMs } from './sider.js'

const SATU_HARI_MS = 24 * 3600 * 1000

export function infoSewa(g) {
    const s = g?.sewa
    if (!s || typeof s !== 'object') return { aktif: true, permanen: false, leave: false, berakhir: null, sisaMs: Infinity, expired: false }
    const leave = s.leave === true
    if (!leave) return { aktif: true, permanen: false, leave: false, berakhir: s.berakhir ?? null, sisaMs: Infinity, expired: false }
    if (String(s.berakhir ?? '').toLowerCase() === 'permanen') {
        return { aktif: true, permanen: true, leave: true, berakhir: 'permanen', sisaMs: Infinity, expired: false }
    }
    const endMs = new Date(s.berakhir || 0).getTime()
    if (!Number.isFinite(endMs) || endMs <= 0) {
        return { aktif: true, permanen: false, leave: true, berakhir: s.berakhir ?? null, sisaMs: Infinity, expired: false }
    }
    const sisaMs = endMs - Date.now()
    return {
        aktif: sisaMs > 0,
        permanen: false,
        leave: true,
        berakhir: s.berakhir,
        endMs,
        sisaMs,
        expired: sisaMs <= 0
    }
}

export function aturSewa(groupJid, { berakhir, leave = true } = {}) {
    return updateGroup(groupJid, { sewa: { berakhir, leave, warnedH1: false } })
}

export function hitungTanggalTambah(basisMs, durasiStr) {
    if (String(durasiStr ?? '').trim().toLowerCase() === 'permanen') return 'permanen'
    const ms = parseDurasiMs(durasiStr)
    if (!ms) return null
    const start = Math.max(Date.now(), Number(basisMs) || 0)
    return new Date(start + ms).toISOString()
}

export async function cekSewaSaatPesan(msg) {
    if (!msg?.isGroup || msg.isOwner) return false
    const g = getGroup(msg.from)
    if (!g) return false
    const st = infoSewa(g)
    if (!st.leave || !st.expired) return false
    if (msg.isCmd && String(msg.command ?? '').toLowerCase() === 'leave') return false
    if (msg.isCmd) {
        await msg.reply('⚠️ Masa sewa grup ini sudah berakhir. Perpanjang sewa melalui owner untuk mengaktifkan kembali bot.').catch(() => {})
        return true
    }
    return false
}

export async function sapuSewa(client) {
    const groups = getAllGroups()
    const now = Date.now()
    for (const g of groups) {
        const gid = g?.GroupJid
        if (!gid) continue
        const st = infoSewa(g)
        if (!st.leave || st.permanen || !st.endMs) continue

        if (st.sisaMs > 0 && st.sisaMs <= SATU_HARI_MS && !g.sewa?.warnedH1) {
            updateGroup(gid, { sewa: { ...g.sewa, warnedH1: true } })
            await client.message.send(gid, {
                conversation: '⚠️ Sewa Akan Berakhir Dalam 1 Hari Lagi!\nSewa Dapat Diperpanjang Melalui Owner'
            }).catch(() => {})
        }

        if (st.sisaMs <= -SATU_HARI_MS) {
            try {
                await client.message.send(gid, {
                    conversation: '👋 Masa sewa grup telah habis lebih dari 1 hari. Bot keluar otomatis.'
                }).catch(() => {})
                await client.group.leaveGroup([gid])
                updateGroup(gid, { sewa: { ...g.sewa, leave: false } })
            } catch {}
        }
    }
}

export function mulaiPenjagaSewa(client) {
    if (globalThis.__sewaTimer) clearInterval(globalThis.__sewaTimer)
    globalThis.__sewaTimer = setInterval(() => {
        sapuSewa(client).catch(() => {})
    }, 30 * 60 * 1000)
}
