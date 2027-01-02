/**
 * groupfetch.js — DB grup (array, defaults + backfill) + metadata cache +
 * blacklist + template + scheduler auto open/close + group event handler.
 * Port dari group-handler.js lama, adapt repo ini:
 *   - config.json (bukan config.js), tanpa reply.js → send teks biasa
 *   - tanpa canvascard (file ga ada) → welcome/goodbye teks aja
 *   - tambah field adminLid: [''] (LID admin, buat check admin mode LID)
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { getConfig, stringifyConfig } from './session-config.js'
import { upsertLid, lidToNumber, numberToLid, cleanId, isLidJid, isPnJid } from './lid-cache.js'
import { logWarn } from "./log.js"

const __dirname = dirname(fileURLToPath(import.meta.url))
const MAIN_DB_PATH = join(__dirname, '../../database/group.json')

// AsyncLocalStorage scope — jadibot punya group.json sendiri di folder sesinya.
// Wrap handleMessage pake: groupScope.run({ path: './jadibot/<nama>/group.json' }, fn)
export const groupScope = new AsyncLocalStorage()
const dbPath = () => groupScope.getStore()?.path ?? MAIN_DB_PATH

const botName = () => getConfig()?.ConfigBot?.Bot?.Name || 'Bot'

// ─── Metadata cache (groupJid -> participants[], 5 menit) ─────────────────────
const GROUP_META_TTL_MS = 5 * 60 * 1000   // 5 menit per entry (sudah ada)
const MAX_GROUP_META = 200                  // max grup di cache sekaligus
const groupMetaCache = new Map()

// Cache LID<->PN anggota grup dari metadata (parity sama lid-cache)
function cacheParticipantLids(participants = []) {
    try {
        for (const p of participants) {
            const jid = p.jid ?? p.id ?? ''
            if (!jid) continue
            const lid = isLidJid(jid) ? cleanId(jid) : cleanId(p.lid ?? '')
            const pn = isPnJid(jid) ? cleanId(jid) : cleanId(p.phoneNumber ?? p.number ?? p.phone ?? '')
            if (lid && pn && lid !== pn) upsertLid({ number: pn, lid })
        }
    } catch { /* lid-cache rusak bukan fatal */ }
}

export async function getGroupParticipants(client, groupJid) {
    if (groupMetaCache.has(groupJid)) return groupMetaCache.get(groupJid)
    try {
        const meta = await client.group.queryGroupMetadata(groupJid)
        const participants = meta?.participants ?? []
        if (groupMetaCache.size >= MAX_GROUP_META) {
            groupMetaCache.delete(groupMetaCache.keys().next().value)
        }
        groupMetaCache.set(groupJid, participants)
        setTimeout(() => groupMetaCache.delete(groupJid), GROUP_META_TTL_MS)
        cacheParticipantLids(participants)
        return participants
    } catch {
        return []
    }
}

/**
 * adminLids(client, groupJid) — LID admin grup, fetch LIVE dari metadata grup.
 * Reuse cache 5 menit dari getGroupParticipants (1 query buat admin + anggota).
 * Ga disimpen di group.json — data mentah participant rawan error/basi.
 * @returns {Promise<string[]>} LID admin (superadmin ikut)
 */
export async function adminLids(client, groupJid) {
    const parts = await getGroupParticipants(client, groupJid)
    return extractAdminLids(parts).filter(Boolean)
}

// Daftar JID gc yang di-blacklist (buat access gate, tanpa circular import)
export function getBlacklistJids() {
    try {
        return new Set(loadDB().filter(g => g.Blacklisted).map(g => g.GroupJid))
    } catch {
        return new Set()
    }
}

// ─── DB Helpers ───────────────────────────────────────────────────────────────
// Semua field WAJIB ada di SEMUA entri group.json (grup lama di-backfill otomatis)
const GROUP_DEFAULTS = {
    Blacklisted: false,
    AutoAI: false,
    AutoAIPersona: '',        // nama file persona autoai (tanpa .txt) — history & persona ikut ini
    Nsfw: false,              // true = kategori/command NSFW muncul & boleh dipakai di grup ini
    OnlyAdmin: false,         // true = cuma ADMIN grup yang boleh pakai bot di grup ini
    anti: { link: [], warn: 1 },   // anti-link: [] = mati · isi: 'all' | 'whatsapp' | 'medsos' · warn = penalty (0 = tanpa warn)
    Welcome: false,
    WelcomeMsg: 'Selamat datang <tag> di <group>! 👋\nKamu member ke-<count> di sini.',
    Goodbye: false,
    GoodbyeMsg: 'Sampai jumpa <tag>! 👋',
    AntiLink: false,
    AntiSpam: false,
    AntiTagAll: false,
    Admingetwarned: false,    // true = ADMIN juga kena warn/kick/anti-* · false = admin bebas
    warnedLid: [],            // [{ lid, penalty, alasan }] — 1 lid 1 entri
    antiloud: { on: false, maxDb: 3, warn: 1 },   // stiker bersuara: hapus kalau peak > -maxDb dBFS · warn = penalty (0 = tanpa warn)
    antitoxic: { on: false, kata: [], warn: 1 },  // kata terlarang per grup (mirip anti.link) · warn = penalty
    antinsfw: { on: false, warn: 1 },             // scan foto NSFW (api-cloud nsfwscan, rate limit 10 dtk)
    afk: [],                  // [{ lid, date (ISO), alasan }] — user yang lagi AFK
    Mute: false,              // mute BOT di grup ini (fitur lama — bukan mute orang)
    MuteLid: [],              // orang yg dibungkam: [{ lid, at, by }] — pesannya dihapus pake dmsg
    BungkamAll: false,        // true = SEMUA orang dibungkam (termasuk admin), kecuali owner
    TotalLockdown: false,     // true = LOCKDOWN TOTAL (owner only): announcement ON + pesan admin
                              //        dihapus + dibales fake error, owner bebas
    TotalLockdownMsg: 'ERR: cant send message. you are not a member',
    TotalLockdownPrev: null,  // state announcement sebelum lockdown (buat di-restore pas off)
    antitagsw: { on: false, warn: 1 },
    antibot: false,
    autoafk: { on: false, intervalMs: 12 * 3600 * 1000 },
    antisider: { on: false, maxMs: 12 * 3600 * 1000 },
    sewa: { berakhir: '', leave: false },
    Maxwarn: '5',
    Warns: {},
    GroupSettings: {
        Open: '05:00',
        Close: '23:00',
        AutoOpenClose: false,
        Absen: '06:00',
        AbsenActive: false
    }
}
export { GROUP_DEFAULTS }

/**
 * Urutan key KANONIK group.json — semua baris ditulis dengan urutan yang sama
 * biar file-nya rapi & enak dibaca (default dulu, metadata grup, sisanya di
 * belakang urut abjad). Dulu tiap baris beda urutan karena ikut urutan file lama.
 */
const URUTAN_KEY = [
    ...Object.keys(GROUP_DEFAULTS),
    'GroupJid', 'GroupName', 'Subject', 'Desc', 'Size', 'AddressingMode',
    'Rows', 'CreatedAt', 'UpdatedAt'
]

/** susun ulang key objek sesuai URUTAN_KEY (key asing ditaruh paling belakang, abjad) */
function urutkanKey(obj) {
    const out = {}
    const sisa = new Set(Object.keys(obj))
    for (const k of URUTAN_KEY) {
        if (!sisa.has(k)) continue
        out[k] = obj[k]
        sisa.delete(k)
    }
    for (const k of [...sisa].sort()) out[k] = obj[k]
    return out
}

function normalizeGroup(g) {
    if (!g || typeof g !== 'object') return g
    const merged = { ...GROUP_DEFAULTS, ...g }
    // field legacy dari file lama HAPUS eksplisit — spread ...g bakal bawa
    // balik field yang udah ga ada di GROUP_DEFAULTS (adminLid dsb abadi)
    delete merged.adminLid
    delete merged.AdminFetchedAt
    // field duplikat/legacy: Participants (raw metadata), Warns (duplikat warnedLid),
    // updatedAt (duplikat UpdatedAt) — jangan disimpan lagi
    delete merged.Participants
    delete merged.Warns
    delete merged.updatedAt
    if (!merged.GroupSettings || typeof merged.GroupSettings !== 'object') {
        merged.GroupSettings = { ...GROUP_DEFAULTS.GroupSettings }
    } else {
        merged.GroupSettings = { ...GROUP_DEFAULTS.GroupSettings, ...merged.GroupSettings }
    }
    // ── anti-link ────────────────────────────────────────────────────────
    const KATEGORI_ANTILINK = ['all', 'whatsapp', 'medsos']
    let linkList = []
    if (merged.anti && typeof merged.anti === 'object' && !Array.isArray(merged.anti)) {
        const raw = merged.anti.link
        if (Array.isArray(raw)) linkList = raw
        else if (typeof raw === 'string' && raw) linkList = raw.split(/[\s,]+/)
    } else if (typeof merged.anti === 'string' && merged.anti) {
        linkList = merged.anti.split(/[\s,]+/)
    }
    // migrasi field lama AntiLink:true → anti.link ['all']
    if (merged.AntiLink === true && linkList.length === 0) linkList = ['all']
    delete merged.AntiLink
    merged.anti = {
        ...(merged.anti && typeof merged.anti === 'object' && !Array.isArray(merged.anti) ? merged.anti : {}),
        link: [...new Set(linkList.map((x) => String(x).trim().toLowerCase()).filter((x) => KATEGORI_ANTILINK.includes(x)))]
    }

    // ── onlyadmin ────────────────────────────────────────────────────────
    merged.OnlyAdmin = merged.OnlyAdmin === true

    // ── maxwarn: angka 1..100 (dulu string) ───────────────────────────────
    const mw = parseInt(merged.Maxwarn ?? 5, 10)
    merged.Maxwarn = Number.isFinite(mw) && mw > 0 ? Math.min(100, mw) : 5

    // ── warnedLid: pastikan array objek rapi ─────────────────────────────
    merged.warnedLid = (Array.isArray(merged.warnedLid) ? merged.warnedLid : [])
        .filter((e) => e && typeof e === 'object')
        .map((e) => ({
            lid: String(e.lid ?? '').replace(/\D/g, ''),
            penalty: Math.max(1, Math.floor(Number(e.penalty) || 1)),
            alasan: String(e.alasan ?? '-')
        }))
        .filter((e) => e.lid)
    // alias huruf-kecil (kalau di group.json ditulis mutelid/bungkamall/...)
    for (const [lower, Camel] of [
        ['admingetwarned', 'Admingetwarned'],
        ['mutelid', 'MuteLid'], ['bungkamall', 'BungkamAll'],
        ['totallockdown', 'TotalLockdown'], ['totallockdownmsg', 'TotalLockdownMsg'],
        ['totallockdownprev', 'TotalLockdownPrev'],
        ['warnedlid', 'warnedLid']
    ]) {
        // cuma dipakai kalau di group.json TIDAK ada versi CamelCase-nya
        const adaCamel = g && Object.prototype.hasOwnProperty.call(g, Camel)
        if (!adaCamel && merged[lower] !== undefined) merged[Camel] = merged[lower]
        delete merged[lower]
    }
    if (!Array.isArray(merged.warnedLid)) merged.warnedLid = []
    merged.Admingetwarned = !!merged.Admingetwarned
    if (!Array.isArray(merged.MuteLid)) merged.MuteLid = []
    merged.BungkamAll = !!merged.BungkamAll
    // ── metadata grup (dari fetchGroupInfo) — dipaksa ada biar bentuk baris sama
    if (typeof merged.Subject !== 'string') merged.Subject = ''
    if (typeof merged.GroupName !== 'string') merged.GroupName = ''
    if (typeof merged.Desc !== 'string') merged.Desc = ''
    merged.Size = Number.isFinite(Number(merged.Size)) ? Number(merged.Size) : 0
    if (typeof merged.AddressingMode !== 'string') merged.AddressingMode = ''
    merged.Rows = Number.isFinite(Number(merged.Rows)) ? Number(merged.Rows) : 0
    merged.CreatedAt = Number.isFinite(Number(merged.CreatedAt)) ? Number(merged.CreatedAt) : 0
    merged.UpdatedAt = Number.isFinite(Number(merged.UpdatedAt)) ? Number(merged.UpdatedAt) : 0
    return urutkanKey(merged)
}

// Format lama (object-map key=jid) -> array; array lama -> normalize + backfill
function loadDB() {
    if (!existsSync(dbPath())) {
        mkdirSync(dirname(dbPath()), { recursive: true })
        writeFileSync(dbPath(), '[]', 'utf-8')
        return []
    }
    try {
        let raw = JSON.parse(readFileSync(dbPath(), 'utf-8'))

        if (!Array.isArray(raw)) {
            if (raw && typeof raw === 'object') {
                // konversi object-map lama -> array
                raw = Object.entries(raw).map(([jid, g], i) => ({
                    Rows: i + 1,
                    GroupName: g?.Subject ?? '',
                    GroupJid: jid,
                    CreatedAt: new Date().toISOString(),
                    ...g
                }))
                saveDB(raw)
                console.warn('⚠️ [group.json] format object-map dikonversi ke array')
            } else {
                return []
            }
        }

        const before = raw.length
        // buang row rusak tanpa GroupJid (biar getGroup match + ga upsert duplikat)
        // Rows = nomor baris (di-renumber tiap load, biar konsisten sama urutan file)
        raw = raw
            .filter(g => g && typeof g === 'object' && g.GroupJid)
            .map(normalizeGroup)
            .map((g, i) => ({ ...g, Rows: i + 1 }))
        if (raw.length !== before) {
            try { saveDB(raw) } catch { }
            console.warn(`⚠️ [group.json] ${before - raw.length} row rusak (tanpa GroupJid) dibuang otomatis`)
        }
        return raw
    } catch (err) {
        logWarn(`⚠️ [group.json] gagal parse (BALIK KE [] — fetch berikutnya bikin ulang!): ${err.message}`)
        return []
    }
}

/**
 * `"anti": { "link": [...] }` ditulis SATU BARIS (isinya cuma 1 field),
 * biar tiap baris grup ga makan 4 baris cuma buat setelan anti-link.
 */
function rapiAnti(teks) {
    return teks.replace(
        /"anti": \{\s*\n\s*("link": \[[^\]]*\])\s*\n\s*\}/g,
        (_m, link) => `"anti": { ${link} }`
    )
}

/**
 * Tulis group.json dalam bentuk RAPI (sama kayak config.json): array primitif
 * (`anti.link`, `MuteLid`, dst) ditulis SATU BARIS; objek tetap multi-baris.
 * Ga nulis kalau isinya sama persis (hemat IO tiap update warn/mute).
 * @returns {boolean} true kalau file beneran berubah
 */
function saveDB(data) {
    const teks = rapiAnti(stringifyConfig(data))
    try {
        if (readFileSync(dbPath(), 'utf-8') === teks) return false
    } catch { /* belum ada / ga kebaca → tulis aja */ }
    writeFileSync(dbPath(), teks, 'utf-8')
    return true
}

/** Flush in-memory group metadata cache (participant data re-fetch saat dibutuhkan). */
export function clearGroupCache() {
    const n = groupMetaCache.size
    groupMetaCache.clear()
    return n
}

/**
 * Rapikan SELURUH database/group.json: normalize tiap baris (hapus field
 * legacy, benerin tipe, isi default baru, samain urutan key) lalu simpan sekali.
 * Idempotent — dipanggil tiap boot, file cuma ditulis kalau ada yang beda.
 * @returns {{rows:number, changed:boolean}}
 */
export function rapikanSemuaGrup() {
    const db = loadDB().map((g) => normalizeGroup(g))
    return { rows: db.length, changed: saveDB(db) }
}

export function getGroup(groupJid) {
    const db = loadDB()
    return db.find(g => g.GroupJid === groupJid) ?? null
}

/** Semua grup yang ada di group.json (buat blacklistgc single_select) */
export function getAllGroups() { return loadDB() }

// LID semua admin grup (superadmin ikut) — participants zapo: { jid, isAdmin, isSuperAdmin, lid?, phoneNumber? }
export function extractAdminLids(participants = []) {
    const out = []
    for (const p of participants) {
        if (!(p.isAdmin || p.isSuperAdmin)) continue
        const jid = p.jid ?? p.id ?? ''
        if (isLidJid(jid)) out.push(cleanId(jid))
        else if (p.lid) out.push(cleanId(p.lid))
        else if (isPnJid(jid)) out.push(numberToLid(cleanId(jid)) || '')
    }
    return [...new Set(out.filter(Boolean))]
}

// Cek admin: LANGSUNG queryGroupMetadata (permintaan user: "mending ga ush
// di taruh di group.json, mending langsung fetch aja") — ga ada cache admin,
// demote/promote langsung kebaca.
export async function isGroupAdmin(client, groupJid, senderLid, senderBare) {
    try {
        const meta = await client.group.queryGroupMetadata(groupJid)
        const admins = extractAdminLids(meta.participants ?? [])
        if (senderLid && admins.includes(senderLid)) return true
        return !!(meta.participants ?? []).some(p => (p.isAdmin || p.isSuperAdmin) && cleanId(p.jid ?? p.id ?? '') === senderBare)
    } catch {
        return false
    }
}

// Compat lama: setGroup(jid, data) → delegasi upsertGroup
export function setGroup(groupJid, data = {}) {
    return upsertGroup(groupJid, data.Subject ?? '', data)
}

// Upsert baris group.json:
// - row baru → GROUP_DEFAULTS + normalize (data di atas defaults)
// - row lama → normalize dulu, data merge, Subject: data → groupName → prev
//   (string kosong JANGAN nimpa — fetch gagal ga boleh hapus nama)
export function upsertGroup(groupJid, groupName = '', data = {}) {
    const db = loadDB()
    const idx = db.findIndex(g => (g.GroupJid ?? g.groupJid) === groupJid)
    const now = Date.now()
    if (idx === -1) {
        const row = normalizeGroup({
            ...data,
            GroupJid: groupJid,
            GroupName: data.GroupName || groupName || '',
            Subject: data.Subject || groupName || '',
            Rows: db.length + 1,
            CreatedAt: now,
            UpdatedAt: now,
            updatedAt: now
        })
        db.push(row)
        saveDB(db)
        return row
    }
    const prev = normalizeGroup(db[idx])
    const next = normalizeGroup({
        ...prev,
        ...data,
        GroupJid: groupJid,
        GroupName: data.GroupName || prev.GroupName || groupName || '',
        Subject: data.Subject || groupName || prev.Subject || '',
        Rows: prev.Rows ?? db.length + 1,
        CreatedAt: prev.CreatedAt ?? now,
        UpdatedAt: now,
        updatedAt: now
    })
    db[idx] = next
    saveDB(db)
    return next
}

// Patch flag/welcome/dll tanpa nyentuh sisanya — row belum ada → buat baru
export function updateGroup(groupJid, patch = {}) {
    const db = loadDB()
    const idx = db.findIndex(g => (g.GroupJid ?? g.groupJid) === groupJid)
    if (idx === -1) return upsertGroup(groupJid, '', patch)
    const prev = normalizeGroup(db[idx])
    const next = normalizeGroup({ ...prev, ...patch, GroupJid: groupJid, UpdatedAt: Date.now(), updatedAt: Date.now() })
    db[idx] = next
    saveDB(db)
    return next
}

/**
 * Update SEMUA grup sekaligus (cuma 1x tulis file) — dipake switch global
 * `.autoai on global` (nyalain AutoAI di tiap grup, bukan config.json).
 * @returns {{ ok: boolean, jumlah: number }}
 */
export function updateAllGroups(patch = {}) {
    const db = loadDB()
    if (!db.length) return { ok: true, jumlah: 0 }
    const waktu = Date.now()
    for (let i = 0; i < db.length; i++) {
        const prev = normalizeGroup(db[i])
        db[i] = normalizeGroup({ ...prev, ...patch, UpdatedAt: waktu, updatedAt: waktu })
    }
    saveDB(db)
    return { ok: true, jumlah: db.length }
}

// Refresh SEMUA grup di group.json — dipanggil pas bot online (restart) biar
// Subject/Desc/adminLid/lid-cache up-to-date tanpa nunggu pesan masuk.
export async function refreshAllGroups(client) {
    const db = loadDB()
    let ok = 0
    for (const g of db) {
        if (!g?.GroupJid) continue
        try {
            const fresh = await fetchGroupInfo(client, g.GroupJid)
            if (fresh) ok++
        } catch { /* grup mungkin ke-delete — biarin */ }
    }
    if (db.length) console.log(`🔄 groupfetch: ${ok}/${db.length} grup di-refresh`)
    return ok
}

export async function fetchGroupInfo(client, jid) {
    try {
        const meta = await client.group.queryGroupMetadata(jid)
        if (!meta) return null

        cacheParticipantLids(meta.participants ?? [])

        // adminLid TANPA disimpen di group.json — plugin yang butuh admin
        // fetch live via queryGroupMetadata (lihat isGroupAdmin/groupstate).
        setGroup(jid, {
            Subject: meta.subject ?? '',
            Desc: meta.desc ?? '',
            Size: meta.size ?? (meta.participants?.length || 0),
            AddressingMode: meta.addressingMode ?? '',
            updatedAt: Date.now()
        })
        return getGroup(jid)
    } catch { return null }
}

// ─── Template Replacer ────────────────────────────────────────────────────────
// Placeholder baru (3 Jan 2027): <tag> <group> <count> <date> <time>.
// Legacy {tag} {group} {count} {date} {time} tetap didukung; {name} lama
// fallback ke tag (tanpa @) atau "Member".
function parseTemplate(template, vars = {}) {
    const peta = {
        name: vars.name ?? (String(vars.tag ?? '').replace(/^@/, '') || 'Member'),
        group: vars.group ?? 'Grup',
        count: vars.count ?? '?',
        tag: vars.tag ?? '',
        date: vars.date ?? new Date().toLocaleDateString('id-ID'),
        time: vars.time ?? new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false })
    }
    let hasil = String(template ?? '')
    for (const [kunci, nilai] of Object.entries(peta)) {
        hasil = hasil.replace(new RegExp(`<${kunci}>`, 'gi'), () => String(nilai ?? ''))
    }
    return hasil.replace(/\{(\w+)\}/g, (asli, kunci) => {
        const k = kunci.toLowerCase()
        return k in peta ? String(peta[k] ?? '') : asli
    })
}
export { parseTemplate }

// ─── Scheduler Store ──────────────────────────────────────────────────────────
const schedulerMap = new Map() // groupJid -> { openTimeout, closeTimeout }

function getWIBTime() {
    const now = new Date(Date.now() + 7 * 3600 * 1000)
    return { h: now.getUTCHours(), m: now.getUTCMinutes() }
}

function msUntil(targetHH, targetMM) {
    const { h, m } = getWIBTime()
    const nowMinutes = h * 60 + m
    const targetMinutes = targetHH * 60 + targetMM
    const diff = targetMinutes - nowMinutes
    // Kalau sudah lewat hari ini, set ke besok
    return (diff <= 0 ? diff + 24 * 60 : diff) * 60 * 1000
}

async function triggerOpen(client, group) {
    try {
        await client.group.setSetting(group.GroupJid, 'announcement', false)
        await client.message.send(group.GroupJid,
            `🔓 *Grup dibuka!*\nGrup sudah dibuka pukul ${group.GroupSettings.Open} WIB.`)
        console.log(`🔓 Auto-open grup: ${group.GroupName} (${group.GroupJid})`)
    } catch (err) {
        logWarn(`⚠️ Auto-open gagal ${group.GroupJid}: ${err.message}`)
    }
    scheduleGroup(client, group.GroupJid)
}

async function triggerClose(client, group) {
    try {
        await client.group.setSetting(group.GroupJid, 'announcement', true)
        await client.message.send(group.GroupJid,
            `🔒 *Grup ditutup!*\nGrup ditutup pukul ${group.GroupSettings.Close} WIB. Sampai besok!`)
        console.log(`🔒 Auto-close grup: ${group.GroupName} (${group.GroupJid})`)
    } catch (err) {
        logWarn(`⚠️ Auto-close gagal ${group.GroupJid}: ${err.message}`)
    }
    scheduleGroup(client, group.GroupJid)
}

export function scheduleGroup(client, groupJid) {
    const group = getGroup(groupJid)
    if (!group || !group.GroupSettings?.AutoOpenClose) {
        cancelSchedule(groupJid)
        return
    }

    cancelSchedule(groupJid)

    // `.autoopen` & `.autoclose` punya flag sendiri (owner 2026-12-15):
    // undefined = anggap nyala (kompatibel sama grup lama).
    const bukaNyala = group.GroupSettings.autoOpenOn !== false
    const tutupNyala = group.GroupSettings.autoCloseOn !== false

    let openTimeout = null
    let closeTimeout = null
    if (bukaNyala) {
        const [openH, openM] = String(group.GroupSettings.Open ?? '00:00').split(':').map(Number)
        openTimeout = setTimeout(() => triggerOpen(client, group), msUntil(openH || 0, openM || 0))
    }
    if (tutupNyala) {
        const [closeH, closeM] = String(group.GroupSettings.Close ?? '00:00').split(':').map(Number)
        closeTimeout = setTimeout(() => triggerClose(client, group), msUntil(closeH || 0, closeM || 0))
    }

    schedulerMap.set(groupJid, { openTimeout, closeTimeout })
    console.log(`⏰ Schedule ${group.GroupName}: buka ${group.GroupSettings.Open} | tutup ${group.GroupSettings.Close}`)
}

export function cancelSchedule(groupJid) {
    const existing = schedulerMap.get(groupJid)
    if (existing) {
        clearTimeout(existing.openTimeout)
        clearTimeout(existing.closeTimeout)
        schedulerMap.delete(groupJid)
    }
}

export function startGroupScheduler(client) {
    const db = loadDB()
    let count = 0
    for (const group of db) {
        if (group.GroupSettings?.AutoOpenClose && !group.Blacklisted && !group.Mute) {
            scheduleGroup(client, group.GroupJid)
            count++
        }
    }
    if (count > 0) console.log(`⏰ Scheduler aktif untuk ${count} grup`)
    return count
}

// ─── Group Event Handler (welcome/goodbye) ────────────────────────────────────
// NOTE: zapo-js belum emit event participant add/remove — fungsi ini dipanggil
// manual (misal dari eval / wiring node_in nanti).
/**
 * Welcome/goodbye gaya FAKE QUOTE GRUP (permintaan owner 2026-12-14):
 *   • quote-nya `"Hello Everyone!"` (seolah nge-reply pesan grup)
 *   • isi pesan + link `wa.me/<nomor>` → WA bikin link preview sendiri
 *   • TANPA custom image preview: biarin WA pakai gambar asli
 *
 * THUMBNAIL LARGE (owner 2026-12-16: "thumbnail welcome goodbye masih kecil
 * bukan large"): dulu preview dibangun MANUAL dengan `previewType: 0` — itu
 * preview KECIL. Sekarang lewat opsi `linkPreview` milik zapo (jalur yang sama
 * dengan `;;play` / menu type 5):
 *   • `previewType: 1` (VIDEO) → WA render thumbnail BESAR
 *   • `thumbnail: { bytes, width, height }` → zapo yang upload jadi HQ
 *     thumbnail (thumbnailDirectPath/mediaKey/sha256) + jpegThumbnail inline
 *   • thumbnail di-crop LANDSCAPE (1024x576 → 640x360 → 480x270, ≤256 KB)
 *     karena banner large itu landscape, bukan kotak 630x630.
 */
export async function kirimFakeQuoteGrup(client, groupJid, {
    teks, mentions = [], nomor = '', participant = '',
    judul = '', deskripsi = '', quoteText = 'Hello Everyone!', foto = null
}) {
    // LINK DI ATAS + `\n` (owner 2026-12-15): WA cuma bikin LINK PREVIEW kalau
    // link-nya ada di teks, dan biar link-nya "hidden" taruh paling atas lalu
    // baru isi pesannya (pola sama kayak kontenLinkPreview()).
    const link = nomor ? `https://wa.me/${String(nomor).replace(/\D/g, '')}` : ''
    const isi = link ? `${link}\n${teks}` : teks

    // THUMBNAIL: foto profil peserta (bukan assets) dulu, fallback aset bot.
    let thumb = null
    if (link && foto?.length) {
        try {
            const { cropLandscape } = await import('../function/linkpreview.js')
            const c = await cropLandscape(foto)
            if (c?.bytes?.length) thumb = { bytes: c.bytes, width: c.w, height: c.h }
        } catch { /* tanpa thumb juga tetap ada preview */ }
    }
    if (!thumb && link) {
        try {
            const { thumbLandscape } = await import('./catetype.js')
            const buf = await thumbLandscape(640, 360)
            if (buf?.length) thumb = { bytes: buf, width: 640, height: 360 }
        } catch { /* tanpa thumbnail juga tetap ada preview */ }
    }

    return client.message.send(groupJid, {
        type: 'text',
        text: isi,
        linkPreview: {
            matchedText: link || undefined,
            previewType: link ? 1 : 0,
            title: String(judul || 'WhatsApp'),
            description: String(deskripsi || (mentions.length ? 'Klik buat chat' : '')).slice(0, 300),
            ...(thumb ? { thumbnail: thumb } : {})
        }
    }, {
        mentions,
        // FAKE QUOTE: zapo ngisi contextInfo.stanzaId/participant/quotedMessage
        // dari opsi `quote` (lihat resolveSendContextInfo) — jadi kita bisa
        // nempelin quotedMessage buatan sendiri tanpa nyimpen pesan asli.
        quote: {
            id: `HELLO-${Date.now().toString(36).toUpperCase()}`,
            participant: participant || groupJid,
            remoteJid: groupJid,
            message: { conversation: String(quoteText) }
        }
    })
}

export async function handleGroupEvent(client, event) {
    const { id: groupJid, participants, action } = event

    try { cacheParticipantLids(participants) } catch { }

    let groupName = ''
    try {
        const meta = await client.group.queryGroupMetadata(groupJid)
        groupName = meta?.subject ?? ''
    } catch { }

    upsertGroup(groupJid, groupName)
    const group = getGroup(groupJid)

    if (!group || group.Blacklisted || group.Mute) return

    const now = new Date()
    const timeStr = now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false, hour: '2-digit', minute: '2-digit' })
    const dateStr = now.toLocaleDateString('id-ID')

    // ── Resolve data peserta ────────────────────────────────────────────
    // PENTING: dulu queryGroupMetadata dipanggil DI DALAM loop (N query untuk N
    // peserta) dan LID dipakai sebagai "nama" kalau PN belum ke-cache. Sekarang
    // metadata diambil SEKALI, lalu dipakai untuk memetakan:
    //   lid → { phoneNumber (PN asli), displayName }
    // `WaGroupParticipant` menyediakan `phoneNumber` + `displayName`, jadi kita
    // tidak perlu nebak dari lid-cache lagi.
    let metaPeserta = []
    try {
        const meta = await client.group.queryGroupMetadata(groupJid)
        metaPeserta = meta?.participants ?? []
    } catch { }

    const petaLid = new Map()
    const petaPn = new Map()
    for (const pt of metaPeserta) {
        const idBersih = String(pt?.jid ?? pt?.id ?? '').split('@')[0].split(':')[0]
        const lidBersih = String(pt?.lid ?? '').split('@')[0].split(':')[0]
        const pnBersih = String(pt?.phoneNumber ?? pt?.pn ?? '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
        const nama = String(pt?.displayName ?? pt?.notify ?? pt?.name ?? '').trim()
        if (lidBersih) petaLid.set(lidBersih, { pn: pnBersih, nama })
        if (idBersih) petaLid.set(idBersih, { pn: pnBersih, nama })
        if (pnBersih) petaPn.set(pnBersih, { lid: lidBersih, nama })
    }

    for (const jid of participants) {
        const idBersih = String(jid).split('@')[0].split(':')[0]
        const asalnyaLid = String(jid).includes('@lid') || idBersih.length >= 14

        // 1) cari data dari metadata grup
        const dariMeta = petaLid.get(idBersih) ?? {}
        let userNumber = dariMeta.pn || ''
        let pushName = dariMeta.nama || ''

        // 2) fallback ke cache LID internal
        if (!userNumber || !pushName) {
            try {
                const { cleanId, lidToNumber, findByLid, findByNumber } = await import('./lid-cache.js')
                if (!userNumber) {
                    const pn = lidToNumber(cleanId(jid))
                    if (pn) userNumber = pn
                }
                if (!pushName) {
                    const entry = findByLid(idBersih) || (userNumber ? findByNumber(userNumber) : null)
                    const nm = String(entry?.name ?? '').trim()
                    if (nm && !['User', 'Bot', 'user', 'bot'].includes(nm) && nm !== userNumber && nm !== idBersih) pushName = nm
                }
            } catch { }
        }

        // 3) fallback ke contacts store
        if (!pushName && client.contacts) {
            try {
                const c = client.contacts.get?.(`${userNumber}@s.whatsapp.net`) || client.contacts.get?.(jid)
                const nm = String(c?.notify ?? c?.name ?? c?.verifiedName ?? '').trim()
                if (nm) pushName = nm
            } catch { }
        }

        // 4) NAMA: jangan pernah tampilkan LID sebagai nama (keluhan user).
        //    Urutan: nama kontak → nomor WA asli → "Member".
        if (!pushName) pushName = userNumber || 'Member'

        // 5) JID untuk mention: pakai PN kalau tahu, kalau tidak pakai LID asli.
        //    Mention harus JID PENUH (bukan angka telanjang) supaya tag nempel.
        const mentionJid = userNumber ? `${userNumber}@s.whatsapp.net` : String(jid)
        const angkaTag = userNumber || idBersih

        // FOTO PROFIL peserta (buat thumbnail LARGE di link preview)
        let fotoPp = null
        try {
            const foto = await client.profile?.getProfilePicture?.(mentionJid, 'image')
            const urlPp = typeof foto === 'string' ? foto : (foto?.url ?? '')
            if (urlPp) {
                const { fetchBinary } = await import('../function/net-v4.js')
                fotoPp = await fetchBinary(urlPp).catch(() => null)
            }
        } catch { /* tanpa PP → thumbnail fallback */ }

        if (action === 'add' && group.Welcome && group.WelcomeMsg) {
            let memberCount = 0
            try { memberCount = metaPeserta.length } catch { }

            const text = parseTemplate(group.WelcomeMsg, {
                group: groupName, count: memberCount,
                tag: `@${angkaTag}`, date: dateStr, time: timeStr
            })
            const mentions = Array.from(new Set([mentionJid, String(jid)]))
            await kirimFakeQuoteGrup(client, groupJid, {
                teks: text, mentions, nomor: angkaTag, participant: mentionJid,
                judul: groupName || 'Grup WhatsApp',
                deskripsi: 'Selamat Datang!',
                quoteText: 'Hello Everyone!',
                foto: fotoPp
            }).catch(err => logWarn(`⚠️ Welcome gagal: ${err.message}`))
        }

        if ((action === 'remove' || action === 'leave') && group.Goodbye && group.GoodbyeMsg) {
            const text = parseTemplate(group.GoodbyeMsg, {
                group: groupName,
                tag: `@${angkaTag}`,
                date: dateStr, time: timeStr
            })
            const mentions = Array.from(new Set([mentionJid, String(jid)]))
            await kirimFakeQuoteGrup(client, groupJid, {
                teks: text, mentions, nomor: angkaTag, participant: mentionJid,
                judul: groupName || 'Grup WhatsApp',
                deskripsi: 'Selamat Tinggal!',
                quoteText: 'Selamat Tinggal!',
                foto: fotoPp
            }).catch(err => logWarn(`⚠️ Goodbye gagal: ${err.message}`))
        }
    }
}
