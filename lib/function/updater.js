/**
 * updater.js — inti sinkronisasi kode dari GitHub (standalone).
 *
 * Hanya pakai modul bawaan Node (fs/path/crypto/child_process) supaya bisa
 * di-import index.js SEBELUM lib/* lain dan tetap jalan saat bootstrap zip
 * minimal (config.json + package.json + index.js + updater.js + update.js).
 *
 * Aturan:
 *  • HANYA folder/file runtime allowlist yang disinkronkan.
 *  • .auth/ · node_modules/ · database/ · agent-helper/ · *.zip TIDAK disentuh.
 *  • config.json TIDAK pernah ditimpa — hanya key yang BELUM ADA yang ditambah.
 *  • Tidak pernah menghapus file lokal.
 *  • npm install otomatis hanya bila package.json berubah / node_modules belum ada.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'

// lib/function/updater.js → ../../ = folder root bot
export const ROOT_DEFAULT = fileURLToPath(new URL('../../', import.meta.url))
const API = 'https://api.github.com'

/** Folder/file runtime yang ikut disinkron. */
export const IKUT = [
    /^commands\//,
    /^lib\//,
    /^assets\//,
    'index.js',
    'test.js',
    'tiktok-searchvideos.js',
    'xnxx-search.js',
    'package.json'
]

/** Pengecualian keras — walau kebetulan cocok IKUT, tetap dilewati. */
export const LEWAT = [
    /^\.auth\//,
    /^\.ffbin\//,
    /^\.npm\//,
    /^node_modules\//,
    /^database\//,
    /^agent-helper\//,
    /^commands\/owner\/database\//,
    /^lib\/autoai\/history\//,
    /^lib\/autoai\/persona\//,
    /^lib\/scraper\/claude-chat\.js$/,
    /^package-lock\.json$/,
    /\.zip$/i
]

export function ikutJalan(path) {
    if (LEWAT.some((re) => re.test(path))) return false
    return IKUT.some((re) => (typeof re === 'string' ? path === re : re.test(path)))
}

/** Serialize config rapi (array primitif satu baris). */
export function stringifyConfig(cfg) {
    const json = JSON.stringify(cfg, null, 2)
    const PRIM = '"(?:[^"\\\\]|\\\\.)*"|-?\\d+(?:\\.\\d+)?|true|false|null'
    const re = new RegExp(`\\[\\n\\s+((?:${PRIM})(?:,\\n\\s+(?:${PRIM}))*)\\n\\s+\\]`, 'g')
    return json.replace(re, (_m, isi) => `[${isi.split(/,\n\s+/).join(', ')}]`)
}

export function bacaConfig(root = ROOT_DEFAULT) {
    try {
        return JSON.parse(readFileSync(join(root, 'config.json'), 'utf8'))
    } catch {
        return null
    }
}

export function tulisConfig(root, cfg) {
    writeFileSync(join(root, 'config.json'), stringifyConfig(cfg))
}

/** Baca blok update dari config; null kalau belum diisi. */
export function sumberUpdate(config) {
    const cfg = config?.update
    const repo = String(cfg?.repo ?? '').trim()
    if (!repo) return null
    return {
        repo,
        branch: String(cfg?.branch ?? '').trim() || 'main',
        token: String(cfg?.token ?? '').trim()
    }
}

function header(src) {
    const h = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'YawaZenWA-update'
    }
    if (src?.token) h.Authorization = `Bearer ${src.token}`
    return h
}

async function apiGet(url, src) {
    const r = await fetch(url, { headers: header(src) })
    if (!r.ok) {
        const teks = await r.text().catch(() => '')
        throw new Error(`GitHub ${r.status}: ${teks.slice(0, 160)}`)
    }
    return r.json()
}

/** Ambil pohon file repo (satu request). */
export async function ambilPohon(src) {
    const url = `${API}/repos/${src.repo}/git/trees/${encodeURIComponent(src.branch)}?recursive=1`
    const j = await apiGet(url, src)
    if (!Array.isArray(j.tree)) throw new Error('respons pohon tidak valid')
    return j
}

/** Isi file dari repo: raw (publik, tanpa token) atau git blob (token ada). */
export async function ambilIsi(src, path, sha) {
    if (src.token) {
        const j = await apiGet(`${API}/repos/${src.repo}/git/blobs/${sha}`, src)
        if (j?.encoding !== 'base64') throw new Error('encoding blob bukan base64')
        return Buffer.from(j.content, 'base64')
    }
    const url = `https://raw.githubusercontent.com/${src.repo}/${encodeURIComponent(src.branch)}/${path.split('/').map(encodeURIComponent).join('/')}`
    const r = await fetch(url, { headers: { 'User-Agent': 'YawaZenWA-update' } })
    if (!r.ok) throw new Error(`raw ${r.status} untuk ${path}`)
    return Buffer.from(await r.arrayBuffer())
}

function gitSha1(buf) {
    return createHash('sha1')
        .update(`blob ${buf.length}\0`)
        .update(buf)
        .digest('hex')
}

/** Daftar file lokal (allowlist) buat deteksi "lokal saja". */
export function daftarLokal(root = ROOT_DEFAULT) {
    const out = []
    const jalan = (rel) => {
        const abs = join(root, rel)
        let entri
        try {
            entri = readdirSync(abs, { withFileTypes: true })
        } catch {
            return
        }
        for (const e of entri) {
            const p = rel ? `${rel}/${e.name}` : e.name
            if (e.isDirectory()) {
                if (ikutJalan(`${p}/`)) jalan(p)
            } else if (ikutJalan(p)) {
                out.push(p)
            }
        }
    }
    for (const d of ['commands', 'lib', 'assets']) jalan(d)
    for (const f of ['index.js', 'test.js', 'tiktok-searchvideos.js', 'xnxx-search.js', 'package.json']) {
        if (existsSync(join(root, f))) out.push(f)
    }
    return out
}

/** Scan: bandingkan SHA1 git lokal vs pohon remote. */
export function scan(root, tree) {
    const remote = new Map()
    for (const e of tree.tree) {
        if (e.type !== 'blob') continue
        if (!ikutJalan(e.path)) continue
        remote.set(e.path, e.sha)
    }

    const baru = []
    const berubah = []
    for (const [path, sha] of remote) {
        const abs = join(root, path)
        if (!existsSync(abs)) {
            baru.push(path)
            continue
        }
        let buf
        try {
            buf = readFileSync(abs)
        } catch {
            baru.push(path)
            continue
        }
        if (gitSha1(buf) !== sha) berubah.push(path)
    }

    const lokalOnly = daftarLokal(root).filter((p) => !remote.has(p) && p !== 'config.json')
    const configSha = tree.tree.find((e) => e.path === 'config.json')?.sha ?? null
    baru.sort()
    berubah.sort()
    return { baru, berubah, lokalOnly, configSha, totalRemote: remote.size }
}

/** Tambah key yang BELUM ADA ke config live (nilai lokal menang, rekursif). */
export function tambahYangHilang(lokal, remote) {
    let n = 0
    for (const [k, v] of Object.entries(remote ?? {})) {
        if (!(k in lokal)) {
            lokal[k] = v
            n++
            continue
        }
        const a = lokal[k]
        if (
            a && v &&
            typeof a === 'object' && typeof v === 'object' &&
            !Array.isArray(a) && !Array.isArray(v)
        ) {
            n += tambahYangHilang(a, v)
        }
    }
    return n
}

/** Cek perubahan (dry-run): pohon + config remote. */
export async function cekUpdate({ root = ROOT_DEFAULT, config = null, src = null } = {}) {
    const cfg = config ?? bacaConfig(root) ?? {}
    const sumber = src ?? sumberUpdate(cfg)
    if (!sumber) return { ok: false, alasan: 'sumber-kosong' }
    const pohon = await ambilPohon(sumber)
    const hasil = scan(root, pohon)
    let remoteConfig = null
    let keyConfig = 0
    if (hasil.configSha) {
        try {
            const buf = await ambilIsi(sumber, 'config.json', hasil.configSha)
            remoteConfig = JSON.parse(buf.toString('utf8'))
            const dummy = JSON.parse(JSON.stringify(cfg ?? {}))
            keyConfig = tambahYangHilang(dummy, remoteConfig)
        } catch { /* config remote gagal dibaca → abaikan */ }
    }
    return { ok: true, src: sumber, pohon, ...hasil, keyConfig, remoteConfig }
}

function remoteSha(pohon, path) {
    const e = pohon.tree.find((t) => t.path === path)
    if (!e?.sha) throw new Error(`sha ${path} tidak ada di pohon`)
    return e.sha
}

async function mapBatas(items, batas, fn) {
    const hasil = new Array(items.length)
    let idx = 0
    const worker = async () => {
        while (idx < items.length) {
            const i = idx++
            hasil[i] = await fn(items[i], i)
        }
    }
    await Promise.all(Array.from({ length: Math.min(batas, items.length) }, worker))
    return hasil
}

/** Download + tulis file baru/berubah. */
export async function pasangFile({ root = ROOT_DEFAULT, src, pohon, daftar = [], batas = 6 } = {}) {
    const gagal = []
    let ok = 0
    await mapBatas(daftar, batas, async (path) => {
        try {
            const sha = remoteSha(pohon, path)
            const buf = await ambilIsi(src, path, sha)
            const abs = join(root, path)
            mkdirSync(dirname(abs), { recursive: true })
            writeFileSync(abs, buf)
            ok++
        } catch (err) {
            gagal.push(`${path} — ${String(err?.message || err).slice(0, 80)}`)
        }
    })
    return { ok, gagal }
}

/** Merge key config.json remote yang belum ada di config live. */
export function mergeConfig({ root = ROOT_DEFAULT, config = null, configPath = null, saveConfig = null, remoteConfig = null } = {}) {
    if (!remoteConfig) return 0
    const live = config ?? bacaConfig(root)
    if (!live) return 0
    const keyBaru = tambahYangHilang(live, remoteConfig)
    if (keyBaru) {
        if (typeof saveConfig === 'function') saveConfig(live, configPath ?? join(root, 'config.json'))
        else tulisConfig(root, live)
    }
    return keyBaru
}

/** node_modules belum ada? */
export function nodeModulesTidakAda(root = ROOT_DEFAULT) {
    return !existsSync(join(root, 'node_modules'))
}

/** Jalankan `npm install --no-audit --no-fund` di root bot. */
export function jalankanNpmInstall(root = ROOT_DEFAULT, { timeoutMs = 10 * 60 * 1000 } = {}) {
    return new Promise((resolve) => {
        let selesai = false
        const akhiri = (r) => { if (!selesai) { selesai = true; resolve(r) } }
        let anak
        try {
            anak = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], {
                cwd: root,
                env: { ...process.env, npm_config_audit: 'false', npm_config_fund: 'false' },
                stdio: ['ignore', 'pipe', 'pipe']
            })
        } catch (err) {
            return akhiri({ ok: false, code: null, output: '', error: String(err?.message ?? err) })
        }
        let output = ''
        const tambah = (d) => { output = (output + String(d)).slice(-8000) }
        anak.stdout?.on('data', tambah)
        anak.stderr?.on('data', tambah)
        const timer = setTimeout(() => {
            try { anak.kill('SIGKILL') } catch {}
            akhiri({ ok: false, code: null, output, error: `npm install timeout ${Math.round(timeoutMs / 1000)}s` })
        }, timeoutMs)
        anak.on('error', (err) => {
            clearTimeout(timer)
            akhiri({ ok: false, code: null, output, error: String(err?.message ?? err) })
        })
        anak.on('close', (code) => {
            clearTimeout(timer)
            akhiri({ ok: code === 0, code, output, error: code === 0 ? '' : `npm install exit ${code}` })
        })
    })
}

/** File inti yang wajib ada supaya bot bisa boot (bukan cuma bootstrap zip). */
export function fileIntiLengkap(root = ROOT_DEFAULT) {
    const wajib = [
        'index.js',
        'package.json',
        'lib/socket.js',
        'lib/handler.js',
        'lib/handler/message.js',
        'lib/handler/commandLoader.js'
    ]
    return wajib.every((f) => existsSync(join(root, f)))
}

/**
 * Auto-update saat start/restart. Gagal jaringan TIDAK melempar kalau file
 * lokal sudah lengkap (cukup warning lalu lanjut boot). Kalau file inti belum
 * ada (bootstrap pertama), pemanggil bisa cek `incomplete` / `error`.
 */
export async function autoUpdateSaatBoot({
    root = ROOT_DEFAULT,
    log = console.log,
    logWarn = console.warn,
    install = true
} = {}) {
    const config = bacaConfig(root)
    if (!config) {
        return { ok: false, alasan: 'config-tidak-ada', incomplete: !fileIntiLengkap(root) }
    }
    const src = sumberUpdate(config)
    if (!src) {
        return { ok: false, alasan: 'sumber-kosong', incomplete: !fileIntiLengkap(root) }
    }
    try {
        const cek = await cekUpdate({ root, config, src })
        if (!cek.ok) {
            return { ok: false, alasan: cek.alasan, incomplete: !fileIntiLengkap(root) }
        }
        const { baru, berubah, pohon, remoteConfig } = cek
        const daftar = [...baru, ...berubah]
        let terpasang = 0
        let gagal = []
        if (daftar.length) {
            log(`🔄 [auto-update] ${src.repo}@${src.branch}: ➕${baru.length} baru ✏️${berubah.length} berubah`)
            const r = await pasangFile({ root, src: cek.src, pohon, daftar })
            terpasang = r.ok
            gagal = r.gagal
        }
        const keyBaru = mergeConfig({ root, config, remoteConfig })
        const pkgBerubah = daftar.includes('package.json')
        let npm = null
        if (install && (pkgBerubah || nodeModulesTidakAda(root))) {
            log(`📦 [auto-update] npm install${pkgBerubah ? ' (package.json berubah)' : ' (node_modules belum ada)'}…`)
            npm = await jalankanNpmInstall(root)
            if (!npm.ok) logWarn(`⚠️ [auto-update] npm install gagal: ${npm.error || String(npm.output).slice(-300)}`)
        }
        return {
            ok: gagal.length === 0,
            terpasang,
            gagal,
            keyBaru,
            pkgBerubah,
            npm,
            baru: baru.length,
            berubah: berubah.length,
            incomplete: !fileIntiLengkap(root)
        }
    } catch (err) {
        return {
            ok: false,
            error: String(err?.message ?? err),
            incomplete: !fileIntiLengkap(root)
        }
    }
}
