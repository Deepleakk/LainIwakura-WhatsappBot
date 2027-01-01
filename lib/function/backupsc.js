/**
 * backupsc.js — kumpulkan SOURCE CODE proyek → satu ZIP di memori.
 *
 * Dipakai `commands/owner/backupsc.js`. Kenapa helper terpisah: daftar file,
 * filter, dan penulis ZIP bisa diuji tanpa WhatsApp/jaringan (lihat
 * agent-helper/testfile/test-backupsc.mjs).
 *
 * Kenapa ZIP ditulis sendiri (bukan `createZip` dari @itsliaaa/starforge):
 * hasil ukur 2026-12-08 — `createZip` jalan ~25 KB/s (1 MB butuh ~40 detik),
 * jadi 29 MB source proyek ini butuh >20 menit. `node:zlib` (deflateRawSync)
 * native: 29 MB selesai <2 detik. Tidak ada dependency baru; format ZIP-nya
 * standar (local header + central directory + EOCD), store-only pun sah kalau
 * deflate tidak mengecilkan data.
 *
 * Yang MASUK: file root (index.js, package.json, package-lock.json, config.json,
 * file root kecil lain), `lib/**`, `commands/**`, `assets/**` TANPA `maker`.
 * Yang DIBUANG: node_modules, .git, database, .auth, tmp, temp, agent-helper,
 * maker di mana pun, session/, .env*, *.pem, *.key, auth_info*, *.log, dan
 * file > 20 MB (dicatat, bukan digagalkan).
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { deflateRawSync } from 'node:zlib'

export const BATAS = {
    ukuranZip: 60 * 1024 * 1024,
    ukuranFile: 20 * 1024 * 1024,
    jumlahFile: 5000
}

/** Folder root yang isinya di-backup (selain file root). */
export const FOLDER_SUMBER = ['lib', 'commands', 'assets']

/** Nama folder (satu segmen path) yang tidak pernah di-backup. */
export const FOLDER_DIBUANG = new Set([
    'node_modules', '.git', 'database', '.auth', 'tmp', 'temp',
    'agent-helper', 'maker', 'session'
])

/**
 * Command tes/diagnosa yang SUDAH DIHAPUS atau sengaja diluar backup.
 * Didaftarkan di sini supaya restore backup LAMA nggak menghidupkan lagi
 * command-nya (permintaan owner 2026-12-13: "blacklist dari backupsc.js").
 */
export const FILE_DIBUANG = new Set([
    'rtest.js', 'tesfiora.js', 'tesgenai.js', 'anikaicache.js',
    'anikaisearch.js', 'anikaidetail.js', 'anikaistream.js',
    'anikai.js', 'aniwaves.js',
    // command tes/diagnostik yang UDAH DIHAPUS dari repo — tetap didaftar biar
    // arsip backup lama nggak ngembaliin file-nya (dijaga tes test-cmdset).
    'swdebug.js', 'synclid.js', 'sbpr.js', 'totallockdown.js',
    'tokendiag.js', 'cekbot.js', 'calllog.js',
])

/** Nama file kredensial/log yang tidak pernah di-backup. */
export function alasanFileDibuang(nama) {
    const n = String(nama).toLowerCase()
    if (FILE_DIBUANG.has(n)) return 'command tes/diagnosa (di-blacklist)'
    if (n === '.env') return 'kredensial .env'
    if (n.startsWith('.env.') && n !== '.env.example') return 'kredensial .env.*'
    if (n.endsWith('.log')) return 'log'
    if (n.endsWith('.pem')) return 'kredensial .pem'
    if (n.endsWith('.key')) return 'kredensial .key'
    if (n.startsWith('auth_info')) return 'kredensial auth_info*'
    // cookies sesi akun tumbal — JANGAN pernah ikut ZIP backup (ZIP-nya dikirim ke WA)
    if (/^cookies(\.txt)?$/.test(n) || n.endsWith('cookies.txt')) return 'kredensial cookies'
    if (/^session(\..*)?$/.test(n)) return 'sesi'
    return null
}

/** Path relatif gaya ZIP: selalu pakai `/`, bukan `\` Windows. */
const keZipPath = (akar, absolut) => relative(akar, absolut).split(sep).join('/')

export const ukuranTeks = (n) => {
    const b = Number(n) || 0
    if (b < 1024) return `${b} B`
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
    return `${(b / 1024 / 1024).toFixed(1)} MB`
}

/**
 * Susun daftar file yang akan di-backup.
 * @param {string} akar root proyek
 * @param {{ batas?: object }} [opsi]
 * @returns {Promise<{berkas: {path:string, ukuran:number, mtime:Date}[],
 *   totalUkuran:number, dilewati: {path:string, alasan:string}[],
 *   folderDilewati: {path:string, alasan:string}[], terpotong:boolean}>}
 */
export async function daftarFile(akar = process.cwd(), opsi = {}) {
    const batas = { ...BATAS, ...(opsi.batas ?? {}) }
    const berkas = []
    const dilewati = []
    const folderDilewati = []
    let totalUkuran = 0
    let terpotong = false

    const catatFile = async (absolut) => {
        if (berkas.length >= batas.jumlahFile) { terpotong = true; return }
        let info
        try { info = await stat(absolut) } catch { return }
        if (!info.isFile()) return
        if (info.size > batas.ukuranFile) {
            dilewati.push({ path: keZipPath(akar, absolut), alasan: `> ${ukuranTeks(batas.ukuranFile)}` })
            return
        }
        berkas.push({ path: keZipPath(akar, absolut), ukuran: info.size, mtime: info.mtime })
        totalUkuran += info.size
    }

    const telusuri = async (dir) => {
        let isi
        try { isi = await readdir(dir, { withFileTypes: true }) } catch { return }
        isi.sort((a, b) => a.name.localeCompare(b.name))
        for (const e of isi) {
            if (terpotong) return
            const absolut = join(dir, e.name)
            if (e.isSymbolicLink()) continue
            if (e.isDirectory()) {
                const nama = e.name.toLowerCase()
                if (FOLDER_DIBUANG.has(nama)) {
                    folderDilewati.push({ path: keZipPath(akar, absolut), alasan: `folder ${e.name}` })
                    continue
                }
                await telusuri(absolut)
                continue
            }
            if (!e.isFile()) continue
            const alasan = alasanFileDibuang(e.name)
            if (alasan) {
                dilewati.push({ path: keZipPath(akar, absolut), alasan })
                continue
            }
            await catatFile(absolut)
        }
    }

    // 1) file root (kecil; yang kebesaran/credentials ikut disaring di catatFile)
    let isiAkar = []
    try { isiAkar = await readdir(akar, { withFileTypes: true }) } catch { /* akar hilang */ }
    isiAkar.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of isiAkar) {
        if (terpotong) break
        if (!e.isFile()) continue
        const alasan = alasanFileDibuang(e.name)
        if (alasan) {
            dilewati.push({ path: e.name, alasan })
            continue
        }
        await catatFile(join(akar, e.name))
    }

    // 2) folder sumber
    for (const folder of FOLDER_SUMBER) {
        if (terpotong) break
        await telusuri(join(akar, folder))
    }

    return { berkas, totalUkuran, dilewati, folderDilewati, terpotong }
}

// ─── Penulis ZIP (native, tanpa dependency) ────────────────────────────────

const TABEL_CRC = (() => {
    const t = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
        t[n] = c
    }
    return t
})()

export function crc32(buf) {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = TABEL_CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
}

/** Waktu DOS (2 detik) untuk header ZIP. */
function waktuDos(d = new Date()) {
    const tahun = Math.max(1980, d.getFullYear())
    return {
        waktu: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
        tanggal: ((tahun - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    }
}

const SIG_LOKAL = 0x04034b50
const SIG_PUSAT = 0x02014b50
const SIG_EOCD = 0x06054b50
const FLAG_UTF8 = 0x0800
const METODE_STORE = 0
const METODE_DEFLATE = 8
const VERSI = 20

/**
 * Bangun ZIP dari entri `{ name, data, mtime? }`.
 * Deflate per entri; kalau hasilnya tidak lebih kecil, simpan store.
 * @returns {Buffer}
 */
export function buatZip(entri) {
    if (entri.length > 0xffff) throw new Error(`entri ZIP ${entri.length} > 65535 (butuh ZIP64)`)
    const lokal = []
    const pusat = []
    let offset = 0

    for (const e of entri) {
        const nama = Buffer.from(String(e.name), 'utf8')
        const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '')
        if (data.length > 0xffffffff) throw new Error(`file ${e.name} > 4 GB`)
        let isi = data
        let metode = METODE_STORE
        if (data.length) {
            const padat = deflateRawSync(data)
            if (padat.length < data.length) { isi = padat; metode = METODE_DEFLATE }
        }
        const crc = crc32(data)
        const { waktu, tanggal } = waktuDos(e.mtime instanceof Date ? e.mtime : new Date())

        const kepala = Buffer.alloc(30)
        kepala.writeUInt32LE(SIG_LOKAL, 0)
        kepala.writeUInt16LE(VERSI, 4)
        kepala.writeUInt16LE(FLAG_UTF8, 6)
        kepala.writeUInt16LE(metode, 8)
        kepala.writeUInt16LE(waktu, 10)
        kepala.writeUInt16LE(tanggal, 12)
        kepala.writeUInt32LE(crc, 14)
        kepala.writeUInt32LE(isi.length, 18)
        kepala.writeUInt32LE(data.length, 22)
        kepala.writeUInt16LE(nama.length, 26)
        kepala.writeUInt16LE(0, 28)
        lokal.push(kepala, nama, isi)

        const catat = Buffer.alloc(46)
        catat.writeUInt32LE(SIG_PUSAT, 0)
        catat.writeUInt16LE(VERSI, 4)
        catat.writeUInt16LE(VERSI, 6)
        catat.writeUInt16LE(FLAG_UTF8, 8)
        catat.writeUInt16LE(metode, 10)
        catat.writeUInt16LE(waktu, 12)
        catat.writeUInt16LE(tanggal, 14)
        catat.writeUInt32LE(crc, 16)
        catat.writeUInt32LE(isi.length, 20)
        catat.writeUInt32LE(data.length, 24)
        catat.writeUInt16LE(nama.length, 28)
        catat.writeUInt16LE(0, 30)
        catat.writeUInt16LE(0, 32)
        catat.writeUInt16LE(0, 34)
        catat.writeUInt16LE(0, 36)
        catat.writeUInt32LE((0o100644 << 16) >>> 0, 38)
        catat.writeUInt32LE(offset, 42)
        pusat.push(catat, nama)

        offset += kepala.length + nama.length + isi.length
    }

    const isiPusat = Buffer.concat(pusat)
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(SIG_EOCD, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(entri.length, 8)
    eocd.writeUInt16LE(entri.length, 10)
    eocd.writeUInt32LE(isiPusat.length, 12)
    eocd.writeUInt32LE(offset, 16)
    eocd.writeUInt16LE(0, 20)

    return Buffer.concat([...lokal, isiPusat, eocd])
}

/** True kalau buffer benar-benar ZIP (magic awal + EOCD di ekor). */
export function zipValid(buffer) {
    const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? [])
    if (b.length < 22) return false
    if (b.subarray(0, 4).toString('hex') !== '504b0304') return false
    return b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) >= 0
}

/**
 * Daftar file + baca isi + ZIP sekaligus, dengan guard batas.
 * @param {string} akar
 * @param {{ batas?: object }} [opsi]
 * @returns {Promise<object>} hasil daftarFile + { zip, ukuranZip }
 */
export async function susunBackup(akar = process.cwd(), opsi = {}) {
    const batas = { ...BATAS, ...(opsi.batas ?? {}) }
    const hasil = await daftarFile(akar, { batas })

    if (hasil.terpotong || hasil.berkas.length > batas.jumlahFile) {
        throw new Error(
            `terlalu banyak file (${hasil.berkas.length}${hasil.terpotong ? '+' : ''}), ` +
            `batas ${batas.jumlahFile}. Backup dibatalkan.`
        )
    }

    const entri = []
    const gagalBaca = []
    for (const f of hasil.berkas) {
        try {
            entri.push({ name: f.path, data: await readFile(join(akar, f.path)), mtime: f.mtime })
        } catch (err) {
            gagalBaca.push({ path: f.path, alasan: `gagal dibaca: ${err?.code ?? err?.message ?? err}` })
        }
    }
    if (gagalBaca.length) {
        const set = new Set(gagalBaca.map(g => g.path))
        hasil.berkas = hasil.berkas.filter(f => !set.has(f.path))
        hasil.totalUkuran = hasil.berkas.reduce((a, f) => a + f.ukuran, 0)
        hasil.dilewati.push(...gagalBaca)
    }

    const zip = buatZip(entri)
    if (zip.length > batas.ukuranZip) {
        throw new Error(
            `ukuran ZIP ${ukuranTeks(zip.length)} melebihi batas ${ukuranTeks(batas.ukuranZip)}. ` +
            'Backup dibatalkan.'
        )
    }
    if (!zipValid(zip)) throw new Error('ZIP yang dibentuk tidak valid (magic/EOCD tidak cocok).')

    return { ...hasil, zip, ukuranZip: zip.length }
}

export default { BATAS, FOLDER_SUMBER, FOLDER_DIBUANG, alasanFileDibuang, daftarFile, buatZip, zipValid, susunBackup, crc32, ukuranTeks }
