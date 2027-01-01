/**
 * afk.js — sistem AFK grup (permintaan owner 2026-12-14).
 *
 * Alur:
 *   `;;afk <alasan>`  → simpan { lid, date, alasan } di group.json
 *   interaksi apa pun → AFK DIBATALKAN (bot nggak ngecek terus-terusan)
 *   `;;afk batal`     → batal manual
 *   saat batal        → hitung durasi + kasih hadiah 1 koin & 1 token per 5 menit
 *   kalau user AFK di-TAG atau di-REPLY → bot kasih tahu orang yang nge-tag
 *
 * Data `group.json`: `afk: [{ lid, date, alasan }]` (date = ISO string lengkap).
 */
import { getGroup, updateGroup, isGroupAdmin } from './groupfetch.js'
import { cleanId } from './lid-cache.js'
import { getKoin, tambahKoin, formatKoin } from '../function/koin.js'
import { getUser, upsertUser } from './fetchuser.js'
import { logError } from './log.js'

const HADIAH_PER_MENIT_GRUP = 5   // 1 koin + 1 token tiap 5 menit

/** Teks durasi: "17 Hari 3 Jam 23 Menit 24 Detik" (satuan nol di depan dibuang). */
export function formatDurasiAfk(ms) {
    const total = Math.max(0, Math.floor(Number(ms) || 0) / 1000)
    const hari = Math.floor(total / 86400)
    const jam = Math.floor((total % 86400) / 3600)
    const menit = Math.floor((total % 3600) / 60)
    const detik = Math.floor(total % 60)
    const bagian = []
    if (hari) bagian.push(`${hari} Hari`)
    if (jam || bagian.length) bagian.push(`${jam} Jam`)
    if (menit || bagian.length) bagian.push(`${menit} Menit`)
    bagian.push(`${detik} Detik`)
    return bagian.join(' ')
}

/** Hadiah AFK: 1 koin + 1 token tiap 5 menit (dibulatkan ke bawah). */
export function hitungHadiahAfk(ms) {
    const menit = Math.floor(Math.max(0, Number(ms) || 0) / 60000)
    const unit = Math.floor(menit / HADIAH_PER_MENIT_GRUP)
    return { menit, koin: unit, token: unit }
}

/** Semua entri AFK di satu grup. */
export function daftarAfk(groupJid) {
    const g = getGroup(groupJid)
    return Array.isArray(g?.afk) ? g.afk : []
}

/** Entri AFK milik satu user. */
export function cariAfk(groupJid, lid) {
    const id = cleanId(lid)
    if (!id) return null
    return daftarAfk(groupJid).find((e) => cleanId(e?.lid) === id) ?? null
}

/** Tandai user AFK (kalau udah ada, tanggalnya diperbarui). */
export function mulaiAfk(groupJid, lid, alasan) {
    const id = cleanId(lid)
    if (!id) return null
    const lain = daftarAfk(groupJid).filter((e) => cleanId(e?.lid) !== id)
    const entri = { lid: id, date: new Date().toISOString(), alasan: String(alasan ?? '').slice(0, 200) }
    updateGroup(groupJid, { afk: [...lain, entri] })
    return entri
}

/** Hapus AFK user, balikin entrinya (null kalau nggak AFK). */
export function hapusAfk(groupJid, lid) {
    const id = cleanId(lid)
    const entri = cariAfk(groupJid, id)
    if (!entri) return null
    updateGroup(groupJid, { afk: daftarAfk(groupJid).filter((e) => cleanId(e?.lid) !== id) })
    return entri
}

/** Kasih hadiah AFK (koin + token) — dipanggil SAAT batal. */
export function beriHadiahAfk(userId, ms) {
    const { koin, token } = hitungHadiahAfk(ms)
    let saldo = null
    let totalToken = null
    try {
        if (koin > 0) saldo = tambahKoin(userId, koin)
    } catch (err) { logError('afk-koin', err) }
    try {
        if (token > 0) {
            const u = getUser(userId)
            if (u && u.Token !== -1) {
                totalToken = Number(u.Token ?? 0) + token
                upsertUser(userId, { Token: totalToken })
            }
        }
    } catch (err) { logError('afk-token', err) }
    return { koin, token, saldo: saldo ?? getKoin(userId), totalToken }
}

/** Ambil jid buat mention dari entri AFK (lid → @lid, angka panjang → @s.whatsapp.net). */
export function jidAfk(lid) {
    const id = cleanId(lid)
    if (!id) return ''
    return id.length >= 14 ? `${id}@lid` : `${id}@s.whatsapp.net`
}

/**
 * Handle pesan grup yang DI-TAG / DI-REPLY ke user AFK.
 * @returns {Promise<boolean>} true kalau udah dibales
 */
export async function handleTagAfk(msg) {
    if (!msg?.isGroup) return false
    const daftar = daftarAfk(msg.from)
    if (!daftar.length) return false

    const teks = String(msg.body ?? msg.text ?? '')
    const disebut = new Set()
    const ctx = msg.message?.extendedTextMessage?.contextInfo ?? msg.rawMessage?.extendedTextMessage?.contextInfo ?? {}
    for (const jid of ctx.mentionedJid ?? []) disebut.add(cleanId(jid))
    const balasanKe = cleanId(msg.quoted?.sender ?? msg.quoted?.key?.participant ?? '')
    if (balasanKe) disebut.add(balasanKe)
    if (!disebut.size && !teks) return false

    const kena = daftar.filter((e) => {
        const id = cleanId(e?.lid)
        if (!id) return false
        if (disebut.has(id)) return true
        // teks @nomor/@lid langsung
        return teks.includes(id)
    })
    if (!kena.length) return false

    // jangan dibales kalau yang nge-tag itu admin/owner? owner: tetap kasih tahu
    const baris = []
    for (const e of kena.slice(0, 5)) {
        const ms = Date.now() - new Date(e.date).getTime()
        const alasan = String(e.alasan ?? '').trim()
        baris.push(
            `@${cleanId(e.lid)} jgn tag sedang afk ‼️\n` +
            `afk sekitar ${formatDurasiAfk(ms)}` +
            (alasan ? ` dengan alasan\n"${alasan}"` : '')
        )
    }

    try {
        await msg.client.message.send(msg.from, {
            conversation: baris.join('\n\n')
        }, { mentions: kena.map((e) => jidAfk(e.lid)).filter(Boolean) })
        return true
    } catch (err) {
        logError('afk-tag', err)
        return false
    }
}

/**
 * Handle user AFK yang berinteraksi (ngetik apa aja) → AFK dibatalkan + hadiah.
 * @returns {Promise<boolean>} true kalau AFK-nya barusan dibatalkan
 */
export async function handleAfkBatal(msg) {
    if (!msg?.isGroup) return false
    const lid = cleanId(msg.senderLid || msg.senderBare || '')
    if (!lid) return false
    const entri = cariAfk(msg.from, lid)
    if (!entri) return false

    const ms = Date.now() - new Date(entri.date).getTime()
    hapusAfk(msg.from, lid)
    const hadiah = beriHadiahAfk(lid, ms)
    const alasan = String(entri.alasan ?? '').trim()

    try {
        await msg.client.message.send(msg.from, {
            conversation:
                `afk dibatalin · ${formatDurasiAfk(ms)}` +
                (alasan ? `\nalasan tadi: "${alasan}"` : '') +
                (hadiah.koin > 0
                    ? `\n💰 +${formatKoin(hadiah.koin)} koin · +${hadiah.token} token`
                    : '')
        })
    } catch (err) { logError('afk-batal', err) }
    return true
}

export default { handleTagAfk, handleAfkBatal, mulaiAfk, hapusAfk, cariAfk, daftarAfk, formatDurasiAfk, hitungHadiahAfk }