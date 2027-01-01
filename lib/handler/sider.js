import { getGroup, getAllGroups, updateGroup } from './groupfetch.js'
import { cleanId } from './lid-cache.js'
import { mulaiAfk, cariAfk, formatDurasiAfk } from './afk.js'
import { isBotItself } from './botself.js'

export const MIN_SIDER_MS = 12 * 3600 * 1000

export function parseDurasiMs(str) {
    const m = /^(\d+)\s*(s|m|h|d)$/i.exec(String(str ?? '').trim())
    if (!m) return null
    const val = parseInt(m[1], 10)
    if (!Number.isFinite(val) || val <= 0) return null
    const u = m[2].toLowerCase()
    if (u === 's') return val * 1000
    if (u === 'm') return val * 60 * 1000
    if (u === 'h') return val * 3600 * 1000
    if (u === 'd') return val * 86400 * 1000
    return null
}

function aktivitasMap() {
    if (!globalThis.__lastSeenGroup) globalThis.__lastSeenGroup = new Map()
    return globalThis.__lastSeenGroup
}

export function catatAktivitasMember(msg) {
    if (!msg?.isGroup || !msg.from) return
    const lid = cleanId(msg.senderLid || msg.senderBare)
    if (!lid || isBotItself(msg.client, lid)) return
    const map = aktivitasMap()
    const key = `${msg.from}:${lid}`
    map.set(key, Date.now())
}

export function daftarSiderGrup(groupJid, minMs = MIN_SIDER_MS) {
    const g = getGroup(groupJid)
    const afkList = Array.isArray(g?.afk) ? g.afk : []
    const now = Date.now()
    const ambang = Math.max(MIN_SIDER_MS, Number(minMs) || MIN_SIDER_MS)
    const out = []
    for (const e of afkList) {
        const lid = cleanId(e?.lid)
        const t = new Date(e?.date || 0).getTime()
        if (!lid || !Number.isFinite(t) || t <= 0) continue
        const durasi = now - t
        if (durasi >= ambang) {
            out.push({ lid, date: e.date, alasan: e.alasan || '', durasiMs: durasi, durasiText: formatDurasiAfk(durasi) })
        }
    }
    out.sort((a, b) => a.durasiMs - b.durasiMs)
    return out
}

export async function jalankanSweepAutoAfk(client) {
    const now = Date.now()
    const map = aktivitasMap()
    const groups = getAllGroups()
    for (const g of groups) {
        const gid = g?.GroupJid
        if (!gid) continue
        const cfg = g.autoafk
        if (cfg?.on && cfg.intervalMs > 0) {
            let participants = []
            try {
                const meta = await client.group.queryGroupMetadata(gid)
                participants = meta?.participants ?? []
            } catch {}
            for (const p of participants) {
                const lid = cleanId(p?.lid || p?.jid || p?.id)
                if (!lid || isBotItself(client, lid)) continue
                const last = map.get(`${gid}:${lid}`) ?? 0
                if (last > 0 && now - last >= cfg.intervalMs && !cariAfk(gid, lid)) {
                    mulaiAfk(gid, lid, 'Auto AFK (tidak aktif)')
                }
            }
        }
        const anti = g.antisider
        if (anti?.on && anti.maxMs >= MIN_SIDER_MS) {
            const siders = daftarSiderGrup(gid, anti.maxMs)
            if (siders.length) {
                const targets = siders.slice(0, 10).map((s) => `${s.lid}@lid`)
                try {
                    await client.group.removeParticipants(gid, targets)
                    const gNow = getGroup(gid)
                    if (gNow?.afk) {
                        const kicked = new Set(siders.slice(0, 10).map(s => s.lid))
                        updateGroup(gid, { afk: gNow.afk.filter(e => !kicked.has(cleanId(e.lid))) })
                    }
                } catch {}
            }
        }
    }
}

export function mulaiPenjagaSider(client) {
    if (globalThis.__siderTimer) clearInterval(globalThis.__siderTimer)
    globalThis.__siderTimer = setInterval(() => {
        jalankanSweepAutoAfk(client).catch(() => {})
    }, 5 * 60 * 1000)
}
