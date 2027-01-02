import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { logLoadingPlugins, logCategoryLoaded, logPluginsDone, logPluginError } from './log.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const CMDS_DIR = join(__dirname, '../../commands')

export const commands = new Map()

/**
 * Modul berat (sharp, canvas, ffmpeg, yt-dlp, sqlite, axios, …) JANGAN
 * di-import di top-level plugin. `loadCommands()` cuma baca meta dari
 * sumber; `run` baru di-import pas command beneran dipanggil.
 */

/**
 * Data statis command dari sumbernya — tanpa import file-nya.
 *
 * Dua bentuk diterima selama migrasi:
 *   • BARU : `export async function command()` + `const data = {...}`
 *   • LAMA : `export async function commands()` + `const meta = {...}`
 */
export function metaFromSource(src, label = 'plugin') {
    const m = String(src).match(/export\s+(?:async\s+function\s+(?:commands|command)\s*\(\s*\)|const\s+(?:commands|command)\s*=\s*async\s*\(\s*\)\s*=>)\s*\{/)
    if (!m) throw new Error(`${label}: ga nemu export command()`)
    const iData = src.indexOf('const data', m.index)
    const iMeta = src.indexOf('const meta', m.index)
    let start = -1
    if (iData >= 0 && (iMeta < 0 || iData < iMeta)) start = iData
    else if (iMeta >= 0) start = iMeta
    if (start < 0) throw new Error(`${label}: ga nemu const data / const meta`)
    const eq = src.indexOf('=', start)
    const brace = src.indexOf('{', eq)
    let depth = 0
    let end = -1
    for (let i = brace; i < src.length; i++) {
        const c = src[i]
        if (c === '{') depth++
        else if (c === '}') {
            depth--
            if (depth === 0) { end = i; break }
        }
    }
    if (end < 0) throw new Error(`${label}: data ga ketutup`)
    const meta = Function(`"use strict"; return (${src.slice(brace, end + 1)})`)()
    if (!meta || typeof meta !== 'object' || !Array.isArray(meta.Name)) {
        throw new Error(`${label}: Name bukan array`)
    }
    return meta
}

/**
 * Ambil objek `const helper = {...}` dari sumber plugin TANPA import file-nya.
 * Dipakai menu buat nampilin `helper.help` (cara pakai) di accordion HTML.
 * Gagal / nggak ada helper → null (command tetap jalan).
 */
export function helperFromSource(src, label = 'plugin') {
    try {
        const s = String(src)
        const m = s.match(/export\s+(?:async\s+function\s+(?:commands|command)\s*\(\s*\)|const\s+(?:commands|command)\s*=\s*async\s*\(\s*\)\s*=>)\s*\{/)
        if (!m) return null
        const iHelper = s.indexOf('const helper', m.index)
        if (iHelper < 0) return null
        const eq = s.indexOf('=', iHelper)
        if (eq < 0) return null
        const brace = s.indexOf('{', eq)
        if (brace < 0) return null
        let depth = 0
        let end = -1
        for (let i = brace; i < s.length; i++) {
            const c = s[i]
            if (c === '{') depth++
            else if (c === '}') {
                depth--
                if (depth === 0) { end = i; break }
            }
        }
        if (end < 0) return null
        const helper = Function(`"use strict"; return (${s.slice(brace, end + 1)})`)()
        return helper && typeof helper === 'object' ? helper : null
    } catch (err) {
        void label
        void err
        return null
    }
}

/**
 * Levenshtein distance — jumlah edit (insert/delete/substitute) minimal
 * buat ubah `a` jadi `b`. Dipakai buat deteksi typo command.
 */
function levenshtein(a, b) {
    if (a === b) return 0
    if (!a.length) return b.length
    if (!b.length) return a.length
    // baris prev/current, cuma 2 array (hemat memori)
    let prev = new Array(b.length + 1)
    let cur = new Array(b.length + 1)
    for (let j = 0; j <= b.length; j++) prev[j] = j
    for (let i = 1; i <= a.length; i++) {
        cur[0] = i
        const ca = a.charCodeAt(i - 1)
        for (let j = 1; j <= b.length; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
            cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
        }
        ;[prev, cur] = [cur, prev]
    }
    return prev[b.length]
}

/**
 * Cari command paling mendekati dari typo.
 *
 * Strategi:
 *  1. Filter panjang — kandidat cuma command yg panjangnya dlm rentang
 *     |len(cmd) - len(input)| ≤ tolerance. "menuu" (5) ga bakal cocok
 *     "listmember" (10) → skip, hemat scan.
 *  2. Levenshtein — di antara kandidat, pilih edit distance terkecil.
 *     "menuu" → "menu" (1 edit), "dwnload" → "download" (1 edit).
 *  3. Syarat lolos — distance ≤ maxDistance (makin panjang input, makin
 *     longgar, tapi tetep dibatasi). Ga ada yg lolos → null.
 */
export function similarity(input) {
    const q = String(input || '').toLowerCase().trim()
    if (!q || q.length < 2) return null
    // toleransi panjang: 1 utk pendek, 2 utk ≥5 huruf
    const lenTol = q.length >= 5 ? 2 : 1
    // max edit distance yg masih dianggap "typo" (bukan command beda)
    const maxDist = q.length <= 4 ? 1 : 2
    let best = null
    for (const key of commands.keys()) {
        // 1. filter panjang
        if (Math.abs(key.length - q.length) > lenTol) continue
        // 2. levenshtein
        const d = levenshtein(q, key)
        // 3. syarat lolos + pilih terbaik (distance terkecil; tie → key lebih pendek)
        if (d > maxDist) continue
        if (!best || d < best.d || (d === best.d && key.length < best.key.length)) {
            best = { key, d }
        }
    }
    return best?.key ?? null
}

/**
 * Kaya similarity(), tapi balikin ARRAY kandidat terurut buat kartu rekomendasi.
 * Tiap item: { key, d, score } — score = persen kecocokan (100 − jarak relatif).
 * "rm" → "crm" (d=1, len=3) → 66.7%. Dipakai handler.js bikin select menu.
 */
export function similarityList(input, limit = 3) {
    const q = String(input || '').toLowerCase().trim()
    if (!q || q.length < 2) return []

    // 1. Coba pencarian ketat dulu (typo dekat: d <= 2)
    const lenTol = q.length >= 5 ? 2 : 1
    const maxDist = q.length <= 4 ? 1 : 2
    const tight = []
    for (const key of commands.keys()) {
        if (Math.abs(key.length - q.length) > lenTol) continue
        const d = levenshtein(q, key)
        if (d > maxDist) continue
        const score = Math.round((1 - d / Math.max(q.length, key.length)) * 1000) / 10
        tight.push({ key, d, score })
    }
    if (tight.length > 0) {
        tight.sort((a, b) => a.d - b.d || b.score - a.score || a.key.length - b.key.length)
        return tight.slice(0, limit)
    }

    // 2. Fallback fuzzy: jika tidak ada typo ketat, cari perintah terdekat di seluruh command
    // Jangan sampai rekomendasi hilang
    const fuzzy = []
    for (const key of commands.keys()) {
        const d = levenshtein(q, key)
        const maxLen = Math.max(q.length, key.length)
        let score = Math.round((1 - d / maxLen) * 1000) / 10

        // Bonus jika awalan sama
        if (q.length >= 3 && key.startsWith(q.slice(0, 3))) {
            score += 15
        } else if (q.length >= 2 && key.startsWith(q.slice(0, 2))) {
            score += 5
        }

        if (score >= 30 || d <= Math.max(3, q.length - 2)) {
            fuzzy.push({ key, d, score })
        }
    }

    fuzzy.sort((a, b) => b.score - a.score || a.d - b.d || a.key.length - b.key.length)
    return fuzzy.slice(0, limit)
}

// ── Cache LRU hasil import plugin (dipakai lazyRun) ─────────────────────
// Masalah lama: hasil import() di-cache selamanya per command, dan tiap mtime
// berubah bikin entry ESM baru (?v=<mtime>) yang tidak pernah dibuang → semua
// command + semua modul yang pernah di-import ikut menetap, RSS tidak turun.
// Node memang tidak bisa unload modul ESM dari module map, jadi fokus kita:
//   1. batasi jumlah `run` yang kita PEGANG (LRU, default 40 entry) — saat
//      evict, reference di-drop supaya GC bisa mengumpulkan sisanya;
//   2. throttle cek mtime (default 3 dtk per file) supaya hot-reload tidak
//      membuat entry ?v= baru pada setiap save bertubi-tubi;
//   3. global.gc() berkala (timer di bawah) supaya V8 mengembalikan halaman
//      heap ke OS.
const DEFAULT_CACHE_CAP = 40
const DEFAULT_STAT_THROTTLE_MS = 3000
/** Entry yang nganggur lebih lama dari ini dibuang walau cap belum penuh. 0 = nonaktif. */
export const DEFAULT_MAX_IDLE_MS = 5 * 60_000   // 5 menit

// State cache disimpan di globalThis supaya Map-nya tetap SATU walau modul ini
// ke-import ulang (hot-reload): timer sweep di bawah selalu menyapu Map yang hidup,
// bukan Map lama yang sudah tak terpakai.
const CACHE_STATE_KEY = '__lainiwakuraCommandLoaderCache'
const store = globalThis[CACHE_STATE_KEY] ?? (globalThis[CACHE_STATE_KEY] = {
    map: new Map(),
    cap: DEFAULT_CACHE_CAP,
    statThrottleMs: DEFAULT_STAT_THROTTLE_MS,
    maxIdleMs: DEFAULT_MAX_IDLE_MS
})
/** key: path absolut file command → { run, mtime, lastStat, lastUsed }. Map = urutan LRU (insertion order). */
const runCache = store.map

function cacheTouch(key) {
    const e = runCache.get(key)
    if (e) { e.lastUsed = Date.now(); runCache.delete(key); runCache.set(key, e) }
}

function cachePut(key, val) {
    runCache.delete(key)
    val.lastUsed = Date.now()
    runCache.set(key, val)
    while (runCache.size > store.cap) {
        // entry paling lama dipakai (pertama di Map) di-drop reference-nya
        runCache.delete(runCache.keys().next().value)
    }
}

/**
 * Buang entry yang sudah nganggur (tidak pernah dipakai) lebih dari maxIdleMs.
 * Ini rem kedua selain cap: cap membatasi JUMLAH entry, TTL membatasi UMUR entry
 * yang jarang dipakai. Command yang dibuang tetap bisa dipakai lagi — dia
 * di-import ulang on-demand saat dipanggil.
 *
 * Catatan jujur: Node tidak punya API untuk unload modul ESM dari module map,
 * jadi ini melepas reference MILIK KITA (closure `run` + apa pun yang cuma
 * terjangkau darinya) supaya bisa di-GC. Kode modul yang sudah pernah di-import
 * tetap menetap di registry ESM selama proses hidup.
 *
 * @param {number} [now] timestamp pembanding (dipakai test)
 * @returns {number} jumlah entry yang dibuang
 */
export function sweepIdleCommandCache(now = Date.now()) {
    if (!(store.maxIdleMs > 0)) return 0
    let dibuang = 0
    for (const [key, e] of runCache) {
        if (now - (e.lastUsed ?? 0) > store.maxIdleMs) { runCache.delete(key); dibuang++ }
    }
    return dibuang
}

/** Atur cap, throttle stat, & TTL idle cache — dipakai test/debug. */
export function setCommandCacheOptions({ cap, statThrottleMs: throttle, maxIdleMs } = {}) {
    if (Number.isFinite(cap) && cap > 0) store.cap = Math.floor(cap)
    if (Number.isFinite(throttle) && throttle >= 0) store.statThrottleMs = throttle
    if (Number.isFinite(maxIdleMs) && maxIdleMs >= 0) store.maxIdleMs = Math.floor(maxIdleMs)
    return { cap: store.cap, statThrottleMs: store.statThrottleMs, maxIdleMs: store.maxIdleMs }
}

/** Kosongkan seluruh cache run. Command di-import ulang on-demand saat dipakai. */
export function clearCommandCache() {
    runCache.clear()
}

/** Info cache untuk debug: { size, cap, statThrottleMs, maxIdleMs, entries: [{ path, mtime, idleMs }] } */
export function cacheStats() {
    const now = Date.now()
    return {
        size: runCache.size,
        cap: store.cap,
        statThrottleMs: store.statThrottleMs,
        maxIdleMs: store.maxIdleMs,
        entries: [...runCache.entries()].map(([path, e]) => ({
            path, mtime: e.mtime, idleMs: now - (e.lastUsed ?? now)
        }))
    }
}

// ── Sapu TTL + GC berkala ───────────────────────────────────────────────
// Tiap 60 dtk: buang entry cache yang nganggur > maxIdleMs, lalu (kalau bot
// dijalankan dengan --expose-gc) paksa GC supaya halaman heap bebas
// dikembalikan ke OS. Timer di-unref (tidak menahan shutdown) dan disimpan di
// globalThis supaya tidak dobel saat modul ini ke-import ulang.
const SWEEP_INTERVAL_MS = 60_000
const GC_TIMER_KEY = '__lainiwakuraCommandLoaderGcTimer'
if (!globalThis[GC_TIMER_KEY]) {
    const t = setInterval(() => {
        try { sweepIdleCommandCache() } catch { /* noop */ }
        if (typeof global.gc === 'function') { try { global.gc() } catch { /* noop */ } }
    }, SWEEP_INTERVAL_MS)
    if (typeof t.unref === 'function') t.unref()
    globalThis[GC_TIMER_KEY] = t
}

/**
 * Bungkus `run` biar plugin-nya baru di-import saat command dipanggil.
 * Import di-cache di LRU bersama (runCache, dibatasi cap) dan dicek mtime-nya
 * (throttle): file ke-edit → URL di-cache-bust (`?v=<mtime>`) → kode baru
 * ke-load otomatis tanpa restart bot. Kalau import baru gagal (file kebaca
 * setengah jalan), fallback ke kode lama. Entry yang sudah ter-evict akan
 * di-import ulang on-demand saat command dipakai lagi.
 */
function lazyRun(cat, file, baseDir = CMDS_DIR) {
    const full = join(baseDir, cat, file)
    return async (msg) => {
        const entry = await ensureLoaded(full)
        return entry.run(msg)
    }
}

/** Pastikan entry LRU untuk `full` ada & mtime-nya cocok; import ulang kalau perlu. */
async function ensureLoaded(full) {
    const now = Date.now()
    let e = runCache.get(full)
    let mtime = e ? e.mtime : 0
    // cek mtime maksimal sekali per statThrottleMs (kecuali belum pernah load)
    if (!e || now - e.lastStat >= store.statThrottleMs) {
        try { mtime = statSync(full).mtimeMs } catch { /* file hilang → pakai cache */ }
        if (e) e.lastStat = now
    }

    if (!e || mtime !== e.mtime) {
        const url = pathToFileURL(full).href + '?v=' + mtime
        try {
            const mod = await import(url)
            const factory = typeof mod.command === 'function'
                ? mod.command
                : (typeof mod.commands === 'function' ? mod.commands : null)
            if (!factory) throw new Error(`${full} ga export command()`)
            const { run } = await factory()
            if (typeof run !== 'function') throw new Error(`${full} ga punya run`)
            cachePut(full, { run, mtime, lastStat: now })
            return runCache.get(full)
        } catch (err) {
            if (!e) throw err
            // edit kebaca setengah / error sementara → tetep jalanin versi lama
            e.mtime = mtime
            e.lastStat = now
            cacheTouch(full)
            return e
        }
    }
    cacheTouch(full)
    return e
}

export async function loadCommands(baseDir = CMDS_DIR) {
    commands.clear()
    logLoadingPlugins()

    const cats = readdirSync(baseDir).filter(f => {
        try { return statSync(join(baseDir, f)).isDirectory() }
        catch { return false }
    })

    let totalFiles = 0

    for (const cat of cats) {
        const catDir = join(baseDir, cat)
        const files = readdirSync(catDir).filter(f => f.endsWith('.js') && !f.startsWith('.'))
        let loaded = 0

        for (const file of files) {
            try {
                const full = join(catDir, file)
                // Meta + helper aja (tanpa import plugin) — modul berat baru nyala pas dipake.
                const src = readFileSync(full, 'utf8')
                const meta = metaFromSource(src, `${cat}/${file}`)
                if (!meta?.Name?.length) continue
                const helpMentah = helperFromSource(src, `${cat}/${file}`)?.help
                const help = Array.isArray(helpMentah)
                    ? helpMentah.map((x) => String(x ?? '')).filter((x) => x.trim())
                    : null
                const run = lazyRun(cat, file, baseDir)

                for (const name of [...(meta.Name ?? []), ...(meta.Alias ?? [])]) {
                    if (!name) continue
                    commands.set(name.toLowerCase(), { meta, run, path: full, help })
                }
                loaded++
                totalFiles++
            } catch (err) {
                logPluginError(`${cat}/${file}`, err.message)
            }
        }
        if (loaded > 0) logCategoryLoaded(cat, loaded)
    }

    logPluginsDone(totalFiles, commands.size)
}
