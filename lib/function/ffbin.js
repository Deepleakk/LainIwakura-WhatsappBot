/**
 * ffbin.js — satu tempat nyari + nyiapin binary `ffmpeg` & `ffprobe`.
 *
 * KENAPA ADA (masalah nyata di panel, laporan owner 2026-13-12):
 *   `spawn ffmpeg ENOENT` — padahal di mesin dev jalan.
 *
 * Dua sebab, dua-duanya khas panel:
 *   1. `ffmpeg-static` mengunduh binernya lewat script `install` (`node install.js`).
 *      Kalau panel pasang dengan `--ignore-scripts` / GitHub diblok / node_modules
 *      disalin tanpa hasil postinstall → `node_modules/ffmpeg-static/ffmpeg`
 *      NGGAK ADA.
 *   2. `.ffbin/ffmpeg` & `.ffbin/ffprobe` isinya SYMLINK ABSOLUT ke path mesin dev
 *      (contoh `/home/Deepleakk/YawaZenWA/...`). Di panel, link itu nunjuk ke
 *      tempat yang nggak ada → ENOENT walau paketnya keinstall. Symlink rusak
 *      juga BIKIN `existsSync()` balik false, jadi kode lama yang cuma ngecek
 *      `existsSync` nganggep "sudah ada" / gagal bikin ulang.
 *
 * Modul ini:
 *   • nyari ffmpeg/ffprobe dari banyak sumber (env → ffmpeg-static →
 *     @ffmpeg-installer/ffmpeg → @ffprobe-installer → PATH sistem),
 *   • MEREPARASI symlink `.ffbin` yang rusak (bukan cuma cek existsSync),
 *   • naro folder binary ke PATH biar library yang `spawn('ffmpeg')` polos jalan,
 *   • kasih pesan diagnosa yang jelas kalau memang nggak ada.
 *
 * Di server yang `install`-nya di-skip, `@ffmpeg-installer/ffmpeg` adalah jalan
 * termudah: binernya dikirim sebagai optionalDependencies per-platform (NGGAK
 * butuh postinstall) — pola yang sama dengan `@ffprobe-installer/ffprobe` yang
 * sudah dipakai repo ini. Pasang: `npm i @ffmpeg-installer/ffmpeg`.
 */
import { existsSync, lstatSync, statSync, chmodSync, mkdirSync, symlinkSync, unlinkSync } from 'node:fs'
import { join, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { logWarn } from '../handler/log.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const EXE = process.platform === 'win32' ? '.exe' : ''
const ffBinDir = join(ROOT, '.ffbin')

const require_ = createRequire(import.meta.url)

/** File dianggap beneran ada kalau ada, file biasa, dan ukurannya wajar. */
export function binaryValid(p) {
    try {
        const st = statSync(p)
        return st.isFile() && st.size > 1024
    } catch {
        return false
    }
}

/** Ada entri di path (termasuk symlink RUSAK) — beda dari existsSync. */
function adaTautan(p) {
    try {
        lstatSync(p)
        return true
    } catch {
        return false
    }
}

/** Ambil path binary dari paket npm, toleran ke `.path` / `default`. */
function dariPaket(namaPaket) {
    try {
        const mod = require_(namaPaket)
        return mod?.path ?? mod?.default?.path ?? mod?.default ?? (typeof mod === 'string' ? mod : null)
    } catch {
        return null
    }
}

/** Cari binary bernama `nama` di PATH sistem. */
function dariPath(nama) {
    for (const dir of String(process.env.PATH ?? '').split(delimiter)) {
        if (!dir) continue
        const p = join(dir, nama)
        if (binaryValid(p)) return p
    }
    return null
}

/** Kandidat ffmpeg, urut prioritas. */
export function kandidatFfmpeg() {
    return [
        process.env.FFMPEG_PATH,
        dariPaket('ffmpeg-static'),
        dariPaket('@ffmpeg-installer/ffmpeg'),
        join(ROOT, 'node_modules', 'ffmpeg-static', `ffmpeg${EXE}`),
        dariPath(`ffmpeg${EXE}`)
    ].filter(Boolean)
}

/** Kandidat ffprobe, urut prioritas (paket meta → paket platform → PATH). */
export function kandidatFfprobe() {
    const daftar = [
        process.env.FFPROBE_PATH,
        dariPaket('@ffprobe-installer/ffprobe'),
        join(ROOT, 'node_modules', 'ffprobe-static', 'bin', process.platform, process.arch, 'ffprobe' + EXE),
        dariPath(`ffprobe${EXE}`)
    ]
    // scan paket platform: node_modules/@ffprobe-installer/<platform>-<arch>/ffprobe
    try {
        const dir = join(ROOT, 'node_modules', '@ffprobe-installer')
        if (existsSync(dir)) {
            const { readdirSync } = require_('node:fs')
            for (const isi of readdirSync(dir)) {
                daftar.push(join(dir, isi, `ffprobe${EXE}`))
            }
        }
    } catch { /* diabaikan */ }
    return daftar.filter(Boolean)
}

export function cariFfmpeg() {
    for (const k of kandidatFfmpeg()) if (binaryValid(k)) return k
    return null
}

export function cariFfprobe() {
    for (const k of kandidatFfprobe()) if (binaryValid(k)) return k
    return null
}

/**
 * Siapkan `.ffbin`: reparasi symlink RUSAK lalu bikin yang belum ada.
 * Balikin path folder-nya.
 */
export function ensureFfBin() {
    mkdirSync(ffBinDir, { recursive: true })
    const pasangan = [['ffmpeg', cariFfmpeg()], ['ffprobe', cariFfprobe()]]
    for (const [nama, sumber] of pasangan) {
        const tujuan = join(ffBinDir, `${nama}${EXE}`)
        const sudahBenar = binaryValid(tujuan)
        if (sudahBenar) continue
        if (!sumber) continue
        // link lama (rusak / nunjuk path mesin lain) WAJIB dibuang dulu —
        // symlinkSync ke path yang sudah ada bakal EEXIST dan link rusaknya
        // nggak pernah kebenerin.
        if (adaTautan(tujuan)) {
            try { unlinkSync(tujuan) } catch { /* lanjut coba bikin */ }
        }
        try {
            symlinkSync(sumber, tujuan)
        } catch (err) {
            // symlink nggak diizinkan (Windows tanpa developer mode) → pakai
            // sumbernya langsung lewat PATH, jangan gagal total.
            logWarn(`[ffbin] gagal bikin symlink ${nama} (${err.code ?? err.message}) — dipakai lewat PATH`)
        }
    }
    return ffBinDir
}

/**
 * Binary kadang ke-copy tanpa bit eksekusi (panel: restore zip / npm dengan
 * mode rusak) → `spawn EACCES` walau filenya ada dan besar. Repair sendiri.
 */
function pastikanExecutable(p) {
    if (!p) return
    try {
        const st = statSync(p)
        if (st.isFile() && !(st.mode & 0o111)) chmodSync(p, 0o755)
    } catch { /* biarkan — nanti spawn yang ngeluh */ }
}

/**
 * Panggil sekali di awal boot: reparasi `.ffbin` + masukin folder binary ke PATH
 * (biar `spawn('ffmpeg')` polos dari library lain juga jalan).
 * @returns {{ffmpegPath: string|null, ffprobePath: string|null, dir: string}}
 */
export function siapkanFfmpeg() {
    const dir = ensureFfBin()
    const ffmpegPath = cariFfmpeg()
    const ffprobePath = cariFfprobe()
    pastikanExecutable(ffmpegPath)
    pastikanExecutable(ffprobePath)

    const dirs = []
    for (const p of [ffmpegPath, ffprobePath]) {
        if (!p) continue
        const d = join(p, '..')
        if (!dirs.includes(d)) dirs.push(d)
    }
    dirs.push(dir) // .ffbin selalu di depan: isinya nama polos `ffmpeg`/`ffprobe`

    const lama = String(process.env.PATH ?? '').split(delimiter).filter(Boolean)
    process.env.PATH = [...dirs, ...lama].join(delimiter)
    return { ffmpegPath, ffprobePath, dir }
}

/** Pesan diagnosa siap tampil kalau ffmpeg/ffprobe nggak ketemu. */
export function diagnosaFfmpeg() {
    const ffmpegPath = cariFfmpeg()
    const ffprobePath = cariFfprobe()
    const baris = []
    if (!ffmpegPath) {
        baris.push(
            'ffmpeg TIDAK ketemu.',
            'Penyebab paling umum: script install `ffmpeg-static` di-skip panel',
            '(`--ignore-scripts` / GitHub diblok) sehingga binernya nggak keunduh.',
            'Cara betulin (pilih salah satu):',
            '  1. npm i @ffmpeg-installer/ffmpeg   ← paling gampang, binernya optionalDependencies (nggak butuh postinstall)',
            '  2. npm rebuild ffmpeg-static        ← jalanin ulang script install-nya',
            '  3. apt install ffmpeg               ← pakai ffmpeg sistem',
            '  4. set env FFMPEG_PATH=/path/ke/ffmpeg'
        )
    }
    if (!ffprobePath) {
        baris.push(
            'ffprobe TIDAK ketemu → durasi media bisa salah (audio stiker kepotong).',
            '  npm i @ffprobe-installer/ffprobe   atau   apt install ffmpeg (satu paket)'
        )
    }
    return baris.join('\n')
}
