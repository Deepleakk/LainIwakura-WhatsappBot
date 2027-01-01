/**
 * persona.js — kelola PERSONA autoai (`lib/autoai/persona/*.txt`).
 *
 * 1 file = 1 persona. Nama persona: spasi otomatis jadi `-`
 * (`kamu adalah ai` → `kamu-adalah-ai.txt`).
 *
 * Isi file:
 *   persona: <namapersona>
 *   creatorLid: <lid pembuat>
 *   groupJid: <jid grup tempat bikin>   ← persona "milik" grup ini
 *
 *   <persona yg user ketik>
 *
 * `groupJid` bikin persona cuma bisa DIHAPUS/DITIMPA dari grup asalnya —
 * grup lain tetep bisa PAKE (setpersona).
 *
 * Dibuat lewat command `.autoai addpersona <nama>|<persona>`.
 *
 * API:
 *   slugPersona(nama)                  → 'pintar-banget'
 *   filePersona(nama)                  → '/.../persona/pintar-banget.txt'
 *   daftarPersona()                    → [{ nama, file, bytes, chars }]
 *   muatPersona(nama)                  → { ok, ada, nama, isi, file }
 *   simpanPersona(nama, isi)           → { ok, file, nama }
 *   hapusPersona(nama)                 → { ok, dihapus }
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const AKAR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** folder persona — MUTABLE biar test pake tmpdir */
export let FOLDER_PERSONA = path.join(AKAR, 'lib', 'autoai', 'persona')
export function setFolderPersona(dir) { FOLDER_PERSONA = dir }

export const MAKS_NAMA = 40
export const MAKS_ISI = 8000

/** nama persona → slug file (spasi → '-', buang karakter aneh) */
export function slugPersona(nama) {
    return String(nama ?? '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9._-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^[-._]+|[-._]+$/g, '')
        .slice(0, MAKS_NAMA)
}

/** path file persona (belum tentu ada) */
export function filePersona(nama) {
    const slug = slugPersona(nama)
    return path.join(FOLDER_PERSONA, `${slug || 'default'}.txt`)
}

function pastikanFolder() {
    fs.mkdirSync(FOLDER_PERSONA, { recursive: true })
}

/** daftar persona yg ada */
export function daftarPersona() {
    if (!fs.existsSync(FOLDER_PERSONA)) return []
    const out = []
    let isiDir = []
    try {
        isiDir = fs.readdirSync(FOLDER_PERSONA)
    } catch {
        return []
    }
    for (const f of isiDir.filter((x) => x.endsWith('.txt')).sort()) {
        const file = path.join(FOLDER_PERSONA, f)
        try {
            const isi = fs.readFileSync(file, 'utf8')
            const bersih = bersihkanHeader(isi)
            out.push({
                nama: path.basename(f, '.txt'),
                file,
                creatorLid: bersih.creatorLid,
                groupJid: bersih.groupJid,
                bytes: Buffer.byteLength(isi),
                chars: bersih.teks.length
            })
        } catch { /* skip file rusak */ }
    }
    return out
}

/**
 * buang baris header (`persona: <nama>` dan `creatorLid: <lid>`) + baris
 * kosong setelahnya. Header boleh ada dua-duanya atau cuma salah satu.
 */
function bersihkanHeader(isi = '') {
    const baris = String(isi).replace(/\r\n?/g, '\n').split('\n')
    let nama = ''
    let creatorLid = ''
    let groupJid = ''
    let i = 0
    for (; i < baris.length; i++) {
        const b = baris[i].trim()
        if (!b) continue
        const mPersona = b.match(/^persona:\s*(.*)$/i)
        const mLid = b.match(/^creatorLid:\s*(.*)$/i)
        const mGrup = b.match(/^groupJid:\s*(.*)$/i)
        if (mPersona) { nama = mPersona[1].trim(); continue }
        if (mLid) { creatorLid = mLid[1].trim(); continue }
        if (mGrup) { groupJid = mGrup[1].trim(); continue }
        break
    }
    return { nama, creatorLid, groupJid, teks: baris.slice(i).join('\n').trim() }
}

/** baca 1 persona */
export function muatPersona(nama) {
    const slug = slugPersona(nama)
    const file = filePersona(nama)
    if (!slug) return { ok: false, ada: false, file, error: 'nama persona kosong/ga valid' }
    if (!fs.existsSync(file)) return { ok: true, ada: false, nama: slug, isi: '', file }
    try {
        const isi = fs.readFileSync(file, 'utf8')
        const { nama: namaDiFile, creatorLid, groupJid, teks } = bersihkanHeader(isi)
        return { ok: true, ada: true, nama: namaDiFile || slug, creatorLid, groupJid, isi: teks, file }
    } catch (e) {
        return { ok: false, ada: false, file, error: `gagal baca persona: ${e.message}` }
    }
}

/**
 * Simpan persona (bikin/timpa). Header otomatis:
 *   persona: <nama>\n\n<isi>
 */
export function simpanPersona(nama, isi, { creatorLid = '', groupJid = '' } = {}) {
    const slug = slugPersona(nama)
    if (!slug) return { ok: false, error: 'nama persona kosong/ga valid (huruf/angka/-/. aja)' }
    const teks = String(isi ?? '').replace(/\r\n?/g, '\n').trim()
    if (!teks) return { ok: false, error: 'isi persona kosong' }
    const potong = teks.length > MAKS_ISI ? `${teks.slice(0, MAKS_ISI)}\n\n[... dipotong, total ${teks.length} char]` : teks
    const file = filePersona(nama)
    const lid = String(creatorLid ?? '').trim()
    const grup = String(groupJid ?? '').trim()
    const isiFile = `persona: ${slug}\n`
        + `${lid ? `creatorLid: ${lid}\n` : ''}`
        + `${grup ? `groupJid: ${grup}\n` : ''}`
        + `\n${potong}\n`
    try {
        pastikanFolder()
        fs.writeFileSync(file, isiFile, 'utf8')
        return { ok: true, file, nama: slug, creatorLid: lid, groupJid: grup, chars: potong.length }
    } catch (e) {
        return { ok: false, file, error: `gagal simpan persona: ${e.message}` }
    }
}

/** hapus persona */
export function hapusPersona(nama) {
    const slug = slugPersona(nama)
    const file = filePersona(nama)
    if (!slug || !fs.existsSync(file)) return { ok: false, dihapus: false, error: 'persona ga ada' }
    try {
        fs.unlinkSync(file)
        return { ok: true, dihapus: true, file }
    } catch (e) {
        return { ok: false, dihapus: false, error: `gagal hapus: ${e.message}` }
    }
}

/**
 * Nama persona TEXT-ONLY buat ditampilin ke user (emoji/unicode/jarak
 * dibuang, spasi → '-'). = slugPersona, dibikin eksplisit biar jelas.
 */
export function namaTampil(nama) {
    return slugPersona(nama) || 'default'
}

export const rapikanNama = namaTampil

export default { slugPersona, namaTampil, filePersona, daftarPersona, muatPersona, simpanPersona, hapusPersona, setFolderPersona, MAKS_NAMA }
