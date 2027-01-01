/**
 * cmd-file.js — mesin `addcmd` / `delcmd` / `replacecmd` / `strukturcmd` / `getcmd`.
 *
 * Owner bisa nambah/ganti/hapus command LANGSUNG dari chat. Kode boleh masuk
 * lewat 3 jalur (lihat `ambilKodeDariMsg`): langsung di pesan, reply pesan
 * teks, atau reply dokumen `.js` / `.txt`.
 *
 * VALIDASI (permintaan owner: "cek dulu format nya ada meta ga ada run ga"):
 *   1. `const data = { … }` / `const meta = { … }` LITERAL (loader baca statis
 *      lewat `metaFromSource`), `Name` array nggak kosong dan `Category` yang
 *      foldernya ada.
 *   2. `export async function command()` (format BARU, dipakai semua 392
 *      command sekarang) ATAU `export async function commands()` (format lama)
 *      masih diterima.
 *   3. `return { data, helper, run }` / `return { meta, run }` ada.
 *   4. Nama file dibersihkan (tanpa `../`, tanpa karakter aneh) — WAJIB di dalam
 *      `commands/`, biar nggak bisa nulis file di luar itu.
 *
 * Setelah file ditulis, registry di-reload supaya command langsung kepakai.
 */
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { metaFromSource, commands as registry } from '../handler/commandLoader.js'

const AKAR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DIR_CMD = join(AKAR, 'commands')

/** Nama file aman: huruf kecil/angka/_/-, maks 40. */
export function namaAman(nama) {
    return String(nama ?? '')
        .trim()
        .toLowerCase()
        .replace(/\.js$/i, '')
        .replace(/[^a-z0-9_-]/g, '')
        .slice(0, 40)
}

/** Pastikan path benar-benar di dalam commands/ (anti path traversal). */
export function diDalamCommands(path) {
    const p = resolve(path)
    return p === DIR_CMD || p.startsWith(DIR_CMD + '/')
}

/**
 * Validasi kode command.
 * @returns {{ok:true, meta:object, kategori:string, nama:string} | {ok:false, reason:string}}
 */
export function validasiKodeCmd(src, namaDiminta = '') {
    const kode = String(src ?? '')
    if (kode.length < 40) return { ok: false, reason: 'kode kependekan / kosong' }
    if (kode.length > 200 * 1024) return { ok: false, reason: 'file kebesaran (maks 200 KB)' }

    let meta
    try {
        meta = metaFromSource(kode, 'unggahan')
    } catch (err) {
        return { ok: false, reason: `meta nggak kebaca: ${err.message}` }
    }
    if (!Array.isArray(meta.Name) || !meta.Name.length) {
        return { ok: false, reason: 'meta.Name kosong' }
    }
    const kategori = Array.isArray(meta.Category) ? String(meta.Category[0] ?? '').trim() : ''
    if (!kategori) return { ok: false, reason: 'meta.Category kosong (contoh: [\'tools\'])' }
    const dirKategori = join(DIR_CMD, kategori)
    if (!diDalamCommands(dirKategori) || !existsSync(dirKategori)) {
        return { ok: false, reason: `kategori "${kategori}" nggak ada di commands/` }
    }
    // Dua bentuk diterima (lihat commandLoader.metaFromSource):
    //   LAMA : export async function commands() + return { meta, run }
    //   BARU : export async function command()  + return { data, helper, run }
    if (!/export\s+(?:async\s+function\s+(?:commands|command)\s*\(|const\s+(?:commands|command)\s*=\s*async)/.test(kode)) {
        return { ok: false, reason: 'nggak ada `export async function command()`' }
    }
    if (!/\breturn\s*\{[^}]*\b(?:meta|data)\b/.test(kode)) {
        return { ok: false, reason: 'nggak ada `return { data, ... }` / `return { meta, ... }`' }
    }
    if (!/\breturn\s*\{[^}]*\brun\b/.test(kode)) {
        return { ok: false, reason: 'nggak ada `run` di dalam return' }
    }

    const nama = namaAman(namaDiminta || meta.Name[0])
    if (!nama) return { ok: false, reason: 'nama command kosong' }
    return { ok: true, meta, kategori, nama }
}

/** Path tujuan penulisan. */
export function pathCmd(kategori, nama) {
    const dir = join(DIR_CMD, kategori)
    const path = join(dir, `${nama}.js`)
    if (!diDalamCommands(path)) throw new Error('path di luar commands/ — ditolak')
    return path
}

/** Cari entri registry buat command tertentu (buat del/replace/struktur). */
export function cariEntri(nama) {
    return registry.get(String(nama ?? '').trim().toLowerCase().replace(/\.js$/i, '')) ?? null
}

/** Reload registry setelah file berubah. */
export async function reloadCmd() {
    const { loadCommands } = await import('../handler/commandLoader.js')
    // loadCommands() mulai dengan `commands.clear()` lalu scan ulang → file baru
    // langsung kepakai, file yang dihapus hilang dari registry.
    try { await loadCommands() } catch { /* biarin: file tetap kebaca saat reload berikut */ }
}

/** Nama file command yang sudah ada, per kategori. */
export function daftarCmd(kategori) {
    try {
        return readdirSync(join(DIR_CMD, kategori))
            .filter((f) => f.endsWith('.js'))
            .map((f) => f.replace(/\.js$/i, ''))
    } catch { return [] }
}

/** Kategori yang tersedia di commands/. */
export function daftarKategori() {
    try {
        return readdirSync(DIR_CMD, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .map((e) => e.name)
    } catch { return [] }
}

/** Contoh kerangka command (buat `<prefix>strukturcmd`) — FORMAT BARU. */
export function kerangkaCmd(nama = 'contoh', kategori = 'tools') {
    return `import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const teks = (msg.args ?? []).join(' ').trim()
        await msg.reply(teks || 'hai')
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('${nama}', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, '${nama}', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['${nama}'],
        Alias: [],
        Category: ['${kategori}'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ ${nama}',
            '',
            '❓ Tulis singkat command ini dipakai buat apa.',
            '📌 Contoh: <prefix>${nama} <argumen>'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
`
}

/**
 * Buang bungkus markdown (```js … ```) dari kode yang ditempel user.
 * Dipakai jalur "reply kode" / "reply dokumen" biar validasi nggak gagal
 * cuma gara-gara fence.
 */
export function bersihkanKode(raw) {
    let t = String(raw ?? '').replace(/^\uFEFF/, '')
    const buka = t.match(/^\s*```[a-zA-Z0-9]*\r?\n/)
    if (buka) {
        t = t.slice(buka[0].length)
        const tutup = t.lastIndexOf('```')
        if (tutup >= 0) t = t.slice(0, tutup)
    }
    return t.trim()
}

/**
 * Ambil KODE sebuah command dari pesan owner — 3 jalur (permintaan owner
 * 2026-12-31, dipakai `addcmd` & `replacecmd`):
 *   1. kode LANGSUNG di pesan      → `.addcmd namacmd <kode…>`
 *   2. REPLY ke pesan TEKS berisi kode
 *   3. REPLY ke DOKUMEN (.js/.txt) yang isinya kode
 *
 * @returns {Promise<{ok:true, kode:string, sumber:string} | {ok:false, reason:string}>}
 */
export async function ambilKodeDariMsg(msg) {
    const args = (msg.args ?? []).map((a) => String(a ?? ''))
    const nama = (args[0] ?? '').trim()

    // ── jalur 1: kode ikut langsung di pesan ────────────────────────────────
    const teksPesan = String(msg.text ?? '').trim()
    if (teksPesan) {
        const spasi = teksPesan.indexOf(' ')
        const sisa = spasi >= 0 ? teksPesan.slice(spasi + 1).trim() : ''
        const kode = bersihkanKode(sisa)
        if (kode.length >= 40) return { ok: true, kode, sumber: 'kode langsung di pesan' }
    }

    // ── jalur 2 & 3: lewat pesan yang di-reply ──────────────────────────────
    const quoted = msg.quoted
    if (quoted) {
        const teksQuoted = bersihkanKode(String(quoted.text ?? ''))
        if (teksQuoted.length >= 40) return { ok: true, kode: teksQuoted, sumber: 'reply pesan teks' }

        const isi = quoted.message || quoted.rawMessage || {}
        const dokumen = isi.documentMessage || isi.documentWithCaptionMessage?.message?.documentMessage
        if (dokumen && typeof quoted.download === 'function') {
            try {
                const buf = await quoted.download()
                const kode = bersihkanKode(Buffer.from(buf ?? []).toString('utf-8'))
                if (kode.length >= 40) return { ok: true, kode, sumber: 'reply dokumen' }
                return { ok: false, reason: 'dokumen yang di-reply kosong / bukan kode' }
            } catch (err) {
                return { ok: false, reason: `dokumen gagal diunduh: ${err.message}` }
            }
        }
    }

    return {
        ok: false,
        reason:
            'Kode nggak ketemu. Kirim lewat salah satu cara:\n' +
            `1. \`${msg.prefix}${nama ? msg.command + ' ' + nama + ' ' : 'addcmd namacmd '}<kode…>\`\n` +
            `2. Reply pesan teks yang isinya kode → \`${msg.prefix}${msg.command || 'addcmd'}${nama ? ' ' + nama : ''}\`\n` +
            `3. Reply dokumen .js/.txt → \`${msg.prefix}${msg.command || 'addcmd'}${nama ? ' ' + nama : ''}\``
    }
}

/** Hapus file command (hanya kalau path-nya di dalam commands/). */
export function hapusCmd(path) {
    if (!diDalamCommands(path)) throw new Error('path di luar commands/ — ditolak')
    if (!existsSync(path)) throw new Error('file command nggak ada')
    unlinkSync(path)
}

/** Tulis file command (bikin folder kategori kalau perlu). */
export function tulisCmd(path, kode) {
    if (!diDalamCommands(path)) throw new Error('path di luar commands/ — ditolak')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, kode, 'utf-8')
    return path
}

/** Baca isi file command (buat strukturcmd/backup). */
export function bacaCmd(path) {
    if (!diDalamCommands(path)) throw new Error('path di luar commands/ — ditolak')
    return readFileSync(path, 'utf-8')
}