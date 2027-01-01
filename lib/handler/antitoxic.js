/**
 * antitoxic.js — hapus pesan yang mengandung KATA TERLARANG per grup.
 *
 * Config: `group.json` → `antitoxic: { on: bool, kata: string[] }`
 * Command: `;;antitoxic on|off|-add:kata|-del:kata` (commands/group/antitoxic.js)
 *
 * Aturan pencocokan:
 *   • teks dinormalisasi dulu (huruf kecil, tanda baca → spasi)
 *   • cocok per KATA UTUH, bukan potongan — "anjing" nggak nangkep "anjingan"
 *     dan kata terlarang "as" nggak nangkep "mas"
 *   • banyak kata sekaligus dipisah koma di command
 *
 * Owner & admin (kecuali `Admingetwarned: true`) dibebaskan — sama seperti
 * antilink/antidmsg, biar aturannya satu pintu.
 *
 * Hapus pesan pakai revoke biasa (BUKAN dmsg — owner 2026-12-16), penalty warn
 * ikut setelan `antitoxic.warn` (`-warn:<n>`, 0 = tanpa penalty).
 */
import { getGroup, isGroupAdmin } from './groupfetch.js'
import { adminProtected } from './warnstore.js'
import { cleanId } from './lid-cache.js'
import { logError } from './log.js'
import { hapusPesanBiasa } from '../function/hapus-pesan.js'
import { terapkanWarnAnti, penaltyAnti } from './anti-warn.js'

/** Huruf kecil, tanda baca jadi spasi, spasi dirapikan. */
export function normalisasiTeks(teks) {
    return String(teks ?? '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Kata terlarang yang muncul di teks (per kata utuh).
 * @param {string} teks
 * @param {string[]} daftar
 * @returns {string[]} daftar kata yang kena
 */
export function cariKataTerlarang(teks, daftar = []) {
    const bersih = normalisasiTeks(teks)
    if (!bersih || !Array.isArray(daftar) || !daftar.length) return []
    const kena = []
    for (const mentah of daftar) {
        const kata = normalisasiTeks(mentah)
        if (!kata) continue
        const re = new RegExp(`(?:^|\\s)${escapeRe(kata)}(?:\\s|$)`, 'u')
        if (re.test(bersih)) kena.push(kata)
    }
    return [...new Set(kena)]
}

/** Rapikan daftar kata: normalisasi, buang kosong/duplikat, batasi 200. */
export function rapikanDaftarKata(daftar = []) {
    const out = []
    for (const k of Array.isArray(daftar) ? daftar : []) {
        const kata = normalisasiTeks(k)
        if (kata && !out.includes(kata)) out.push(kata)
    }
    return out.slice(0, 200)
}

/**
 * Tangani pesan grup: kalau ada kata terlarang → hapus + kasih tahu.
 * @returns {Promise<boolean>} true = pesan ditangani
 */
export async function handleAntiToxic(msg) {
    if (!msg?.isGroup || msg.isCmd) return false
    const g = getGroup(msg.from)
    const setelan = g?.antitoxic
    if (!setelan?.on) return false
    const kata = Array.isArray(setelan.kata) ? setelan.kata : []
    if (!kata.length) return false

    const teks = msg.body ?? msg.text ?? ''
    const kena = cariKataTerlarang(teks, kata)
    if (!kena.length) return false

    if (msg.isOwner) return false
    let isAdm = false
    try { isAdm = await isGroupAdmin(msg.client, msg.from, msg.senderLid, msg.senderBare) } catch { /* bukan admin */ }
    if (adminProtected(g, isAdm)) return false

    try {
        // BOT BUKAN ADMIN → hapus nggak bakal jalan, kabarin pelaku + admin
        const { botAdminDi, kabarBotBukanAdmin } = await import('./botadmin.js')
        if (await botAdminDi(msg.client, msg.from) === false) {
            await kabarBotBukanAdmin(msg, { judul: 'Toxic', kata: 'kata terlarang' })
            return true
        }
        const lid = cleanId(msg.senderLid || msg.senderBare || '')
        const dihapus = await hapusPesanBiasa(msg)
        const w = await terapkanWarnAnti(msg, { lid, penalty: penaltyAnti(setelan.warn, 1), alasan: 'antitoxic' })
        await msg.client.message.send(msg.from, {
            conversation:
                '⚠️ *Toxic Detected*\n' +
                `Pesan dari ${lid ? `@${lid}` : 'kamu'} sudah dihapus karena kata terlarang (${kena.join(', ')})` +
                (dihapus ? '' : '\n_(hapus gagal, cek admin bot)_') +
                (w.dilewati ? '' : `\n${w.teks}`)
        })
        return true
    } catch (err) {
        logError('antitoxic', err)
        return false
    }
}