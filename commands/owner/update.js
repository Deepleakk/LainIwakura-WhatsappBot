import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { getConfig, saveConfig, getConfigPath } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

/**
 * .update — sinkronisasi kode dari GitHub.
 *
 *   .update        cek perubahan (dry-run, tanpa ubah apa pun)
 *   .update yes    eksekusi: download file baru + yang berubah, merge config
 *
 * Sumber diatur di config.json → blok "update":
 *   "update": { "repo": "user/nama-repo", "branch": "main", "token": "" }
 *
 * Aturan main:
 *  • HANYA folder/file runtime yang disinkronkan (allowlist di bawah).
 *  • .auth/ · node_modules/ · database/ · agent-helper/ · *.zip TIDAK disentuh.
 *  • config.json TIDAK pernah ditimpa — hanya key yang BELUM ADA yang ditambah
 *    (nilai panel selalu menang).
 *  • Tidak pernah menghapus file — file lama yang ada di panel dibiarkan.
 */

// new URL('../../', …) sudah menunjuk folder root bot — jangan dirname() lagi
// (dirname('/home/container/') = '/home' → semua file dianggap tidak ada)
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const API = 'https://api.github.com'

/** Folder/file runtime yang ikut disinkron. */
const IKUT = [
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
const LEWAT = [
    /^\.auth\//,
    /^\.ffbin\//,
    /^\.npm\//,
    /^node_modules\//,
    /^database\//,
    /^agent-helper\//,
    /^commands\/owner\/database\//,      // folder log nyasar lama
    /^lib\/autoai\/history\//,           // log chat — hidup, jangan ditimpa
    /^lib\/autoai\/persona\//,           // persona runtime per grup
    /^lib\/scraper\/claude-chat\.js$/,   // self-patch (session key nempel di file)
    /^package-lock\.json$/,
    /\.zip$/i
]

const MAKS_TAMPIL = 15

function ikutJalan(path) {
    if (LEWAT.some((re) => re.test(path))) return false
    return IKUT.some((re) =>
        typeof re === 'string' ? path === re : re.test(path)
    )
}

function gitSha1(buf) {
    return createHash('sha1')
        .update(`blob ${buf.length}\0`)
        .update(buf)
        .digest('hex')
}

function header(cfg) {
    const h = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'YawaZenWA-update'
    }
    if (cfg.token) h.Authorization = `Bearer ${cfg.token}`
    return h
}

async function apiGet(url, cfg) {
    const r = await fetch(url, { headers: header(cfg) })
    if (!r.ok) {
        const teks = await r.text().catch(() => '')
        throw new Error(`GitHub ${r.status}: ${teks.slice(0, 160)}`)
    }
    return r.json()
}

/** Baca blok update dari config; null kalau belum diisi. */
function sumberUpdate() {
    const cfg = getConfig()?.update
    const repo = String(cfg?.repo ?? '').trim()
    if (!repo) return null
    return {
        repo,
        branch: String(cfg?.branch ?? '').trim() || 'main',
        token: String(cfg?.token ?? '').trim()
    }
}

/** Ambil pohon file repo (satu request). */
async function ambilPohon(src) {
    const url = `${API}/repos/${src.repo}/git/trees/${encodeURIComponent(src.branch)}?recursive=1`
    const j = await apiGet(url, src)
    if (!Array.isArray(j.tree)) throw new Error('respons pohon tidak valid')
    return j
}

/** Isi file dari repo: raw (publik, tanpa token) atau git blob (token ada). */
async function ambilIsi(src, path, sha) {
    if (src.token) {
        const j = await apiGet(`${API}/repos/${src.repo}/git/blobs/${sha}`, src)
        if (j?.encoding !== 'base64') throw new Error('encoding blob bukan base64')
        return Buffer.from(j.content, 'base64')
    }
    const url = `https://raw.githubusercontent.com/${src.repo}/${encodeURIComponent(src.branch)}/${path.split('/').map(encodeURIComponent).join('/')}`
    const r = await fetch(url)
    if (!r.ok) throw new Error(`raw ${r.status} untuk ${path}`)
    return Buffer.from(await r.arrayBuffer())
}

/** Daftar file lokal (allowlist) buat deteksi "lokal saja". */
function daftarLokal() {
    const out = []
    const jalan = (rel) => {
        const abs = join(ROOT, rel)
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
        if (existsSync(join(ROOT, f))) out.push(f)
    }
    return out
}

/** Scan: bandingkan SHA1 git lokal vs pohon remote. */
function scan(tree, src) {
    const remote = new Map()
    for (const e of tree.tree) {
        if (e.type !== 'blob') continue
        if (!ikutJalan(e.path)) continue
        remote.set(e.path, e.sha)
    }

    const baru = []
    const berubah = []
    for (const [path, sha] of remote) {
        const abs = join(ROOT, path)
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

    const lokalOnly = daftarLokal().filter((p) => !remote.has(p) && p !== 'config.json')

    // config.json: dicek terpisah (merge, bukan timpa)
    const configSha = tree.tree.find((e) => e.path === 'config.json')?.sha ?? null

    baru.sort()
    berubah.sort()
    return { baru, berubah, lokalOnly, configSha, totalRemote: remote.size }
}

/** Tambah key yang BELUM ADA ke config live (nilai lokal menang, rekursif). */
function tambahYangHilang(lokal, remote) {
    let n = 0
    for (const [k, v] of Object.entries(remote)) {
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

function barisDaftar(tanda, daftar) {
    const tampil = daftar.slice(0, MAKS_TAMPIL).map((p) => `${tanda} \`${p}\``)
    if (daftar.length > MAKS_TAMPIL) {
        tampil.push(`… +${daftar.length - MAKS_TAMPIL} lagi`)
    }
    return tampil
}

/* ── inti ── */
async function jalankan(msg, mode) {
    const pfx = msg.prefix || ''
    const src = sumberUpdate()
    if (!src) {
        return msg.reply(
            `❌ *Belum ada sumber update.*\nIsi dulu \`config.json\` → blok \`update\`:\n` +
            `\`\`\`\n"update": { "repo": "user/repo", "branch": "main", "token": "" }\n\`\`\`\n` +
            `token wajib kalau repo private.`
        )
    }

    const pohon = await ambilPohon(src)
    const hasil = scan(pohon, src)
    const { baru, berubah, lokalOnly, configSha } = hasil
    const ada = baru.length + berubah.length

    // Cek key baru di config.json remote (dry-run dulu — belum nulis)
    let keyConfig = 0
    if (configSha) {
        try {
            const buf = await ambilIsi(src, 'config.json', configSha)
            const rem = JSON.parse(buf.toString('utf8'))
            const dummy = JSON.parse(JSON.stringify(getConfig()))
            keyConfig = tambahYangHilang(dummy, rem)
        } catch { /* config remote gagal dibaca → abaikan */ }
    }

    const sumber = `📡 *UPDATE* — \`${src.repo}\`@${src.branch}\n`
    const ringkas = [
        `➕ baru: *${baru.length}*`,
        `✏️ berubah: *${berubah.length}*`,
        `🔑 config.json key baru: *${keyConfig}*`,
        lokalOnly.length ? `📦 lokal saja (dibiarkan): *${lokalOnly.length}*` : null
    ].filter(Boolean).join('\n')

    if (mode !== 'yes') {
        if (!ada && !keyConfig) {
            await msg.react('✅').catch(() => {})
            return msg.reply(`${sumber}✅ *Sudah terbaru*, tidak ada yang perlu diunduh.`)
        }
        const daftar = [
            ...barisDaftar('➕', baru),
            ...barisDaftar('✏️', berubah)
        ]
        await msg.react('✅').catch(() => {})
        return msg.reply(
            `${sumber}${ringkas}\n\n${daftar.join('\n')}\n\n` +
            `Ketik *${pfx}update yes* buat eksekusi.`
        )
    }

    if (!ada && !keyConfig) {
        await msg.react('✅').catch(() => {})
        return msg.reply(`${sumber}✅ Tidak ada perubahan — sudah terbaru.`)
    }

    // ── eksekusi ──
    const gagal = []
    let ok = 0
    for (const path of [...baru, ...berubah]) {
        try {
            const sha = remoteSha(pohon, path)
            const buf = await ambilIsi(src, path, sha)
            const abs = join(ROOT, path)
            mkdirSync(dirname(abs), { recursive: true })
            writeFileSync(abs, buf)
            ok++
        } catch (err) {
            gagal.push(`${path} — ${String(err?.message || err).slice(0, 80)}`)
        }
    }

    // config.json → merge (tambah key yang hilang saja)
    let keyBaru = 0
    if (configSha) {
        try {
            const buf = await ambilIsi(src, 'config.json', configSha)
            const rem = JSON.parse(buf.toString('utf8'))
            const live = getConfig()
            keyBaru = tambahYangHilang(live, rem)
            if (keyBaru) saveConfig(live, getConfigPath())
        } catch (err) {
            gagal.push(`config.json — ${String(err?.message || err).slice(0, 80)}`)
        }
    }

    const pkgBerubah = berubah.includes('package.json')

    const laporan = [
        sumber,
        `✅ terpasang: *${ok}* file`,
        keyBaru ? `🔑 config.json: *${keyBaru}* key baru ditambahkan` : null,
        gagal.length ? `❌ gagal: *${gagal.length}*` : null,
        pkgBerubah ? `📦 package.json berubah → jalankan \`npm install\` dulu` : null
    ].filter(Boolean).join('\n')

    const catatan = berubah.some((p) => p.startsWith('lib/'))
        ? `\n\nℹ️ Ada perubahan \`lib/\` → jalankan *${pfx}restart* biar ke-load ulang. (command baru/berubah otomatis kebaca)`
        : `\n\nℹ️ Command sudah otomatis kebaca ulang, tidak perlu restart.`

    await msg.react(gagal.length ? '⚠️' : '✅').catch(() => {})
    return msg.reply(
        laporan +
        (gagal.length ? `\n\n${gagal.slice(0, 5).join('\n')}` : '') +
        catatan
    )
}

function remoteSha(pohon, path) {
    const e = pohon.tree.find((t) => t.path === path)
    if (!e?.sha) throw new Error(`sha ${path} tidak ada di pohon`)
    return e.sha
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const arg = String(msg.text ?? '').trim().toLowerCase()
        const mode = ['yes', 'install', 'ya', 'y'].includes(arg) ? 'yes' : 'check'
        await jalankan(msg, mode)
    } catch (err) {
        if (debugAktif()) logError('update', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'update', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['update'],
        Alias: ['cekupdate', 'sync'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕦𝕡𝕕𝕒𝕥𝕖',
            '',
            '❓ Sinkronisasi kode bot dari GitHub: cek lalu pasang file baru/berubah. config.json hanya digabung (key baru ditambah), tidak pernah ditimpa.',
            '📌 Contoh: <prefix>update — cek perubahan dulu',
            '📌 Contoh: <prefix>update yes — eksekusi unduhan'
        ],
        proses: ['⏳ Sedang Mengecek Update Dari GitHub, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Gagal Mengecek Update!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
