/**
 * lastchat.js — baca pesan dari DATABASE `.auth/state.sqlite` (mailbox_messages).
 *
 * Dipakai `;;lastchat`. Tabel: message_id, thread_jid, sender_jid, from_me,
 * timestamp_ms, message_bytes.
 *
 * SISTEM ID (permintaan owner 2026-12-15): tiap pesan punya ID **nomor urut per
 * user di chat itu** — pesan pertama user = #1, berikutnya #2, dst. Kalau chat
 * seorang user udah 143 kali kedeteksi, pesan berikutnya = #144. BUKAN message_id WA.
 */
import Database from 'better-sqlite3'
import { proto } from 'zapo-js'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

function resolveDbPath(sessionId) {
    // override buat tes (jangan dipakai di produksi)
    if (process.env.LASTCHAT_DB) return process.env.LASTCHAT_DB
    const sid = String(sessionId ?? '').trim()
    if (sid) {
        const jdb = join(__dirname, `../../jadibot/${sid}/state.sqlite`)
        if (existsSync(jdb)) return jdb
    }
    return join(__dirname, '../../.auth/state.sqlite')
}

function bukaDb() {
    const p = resolveDbPath(process.env.DS_SESSION_ID)
    if (!existsSync(p)) return null
    try { return new Database(p, { readonly: true }) } catch { return null }
}

const SQL_DASAR = `
    SELECT message_id, sender_jid, from_me, timestamp_ms, message_bytes,
           ROW_NUMBER() OVER (PARTITION BY sender_jid ORDER BY timestamp_ms ASC, message_id ASC) AS id_user
    FROM mailbox_messages
    WHERE thread_jid = @thread
`

/**
 * Daftar pesan terakhir.
 * @param {string} thread jid chat (grup/private)
 * @param {{limit?:number, senderJid?:string, sessionId?:string}} opsi
 * @returns {Array<{id:number, messageId:string, senderJid:string, fromMe:boolean, waktu:number, bytes:Buffer}>}
 */
export function daftarPesan(thread, { limit = 10, senderJid = '', sessionId = '' } = {}) {
    const db = bukaDb()
    if (!db) return []
    try {
        const batas = Math.max(1, Math.min(200, Number(limit) || 10))
        // BUG yang dibenerin: dulu urutannya `id_user DESC` — padahal id_user itu
        // nomor urut PER USER. Jadi kalau ada user lama yang pesannya banyak
        // (mis. 1500) tapi terakhir ngomong kemarin, dia muncul di ATAS pesan
        // yang baru masuk 1 menit lalu → keliatan "nyasar / jam-nya jauh".
        // Sekarang: NOMOR dihitung penuh dulu (id tetap stabil per user),
        // baru DAFTAR diurutkan pakai WAKTU (timestamp_ms DESC).
        const sql = `SELECT * FROM (${SQL_DASAR})
                     WHERE (@sender = '' OR sender_jid = @sender)
                     ORDER BY timestamp_ms DESC LIMIT @batas`
        const rows = db.prepare(sql).all({ thread, sender: senderJid || '', batas })
        return rows.map((r) => ({
            id: Number(r.id_user),
            messageId: String(r.message_id ?? ''),
            senderJid: String(r.sender_jid ?? ''),
            fromMe: !!r.from_me,
            waktu: Number(r.timestamp_ms ?? 0),
            bytes: r.message_bytes
        }))
    } catch {
        return []
    } finally {
        try { db.close() } catch { /* noop */ }
    }
}

/** Ambil SATU pesan berdasarkan ID urut user (per chat). */
export function ambilPesan(thread, id, { senderJid = '', sessionId = '' } = {}) {
    const db = bukaDb()
    if (!db) return null
    try {
        const sql = `SELECT * FROM (${SQL_DASAR}) WHERE id_user = @id ${senderJid ? 'AND sender_jid = @sender' : ''} LIMIT 1`
        const r = db.prepare(sql).get({ thread, id: Number(id) || 0, sender: senderJid })
        if (!r) return null
        return {
            id: Number(r.id_user),
            messageId: String(r.message_id ?? ''),
            senderJid: String(r.sender_jid ?? ''),
            fromMe: !!r.from_me,
            waktu: Number(r.timestamp_ms ?? 0),
            bytes: r.message_bytes
        }
    } catch {
        return null
    } finally {
        try { db.close() } catch { /* noop */ }
    }
}

/** Ubah bytes DB → objek proto Message (butuh `proto` dari zapo). */
export function decodePesan(proto, bytes) {
    if (!bytes?.length) return null
    try { return proto.Message.decode(bytes) } catch { return null }
}

/** Ambil teks singkat dari proto Message (buat ditampilin di list). */
export function teksSingkat(m = {}) {
    const isi = m.conversation
        ?? m.extendedTextMessage?.text
        ?? m.imageMessage?.caption
        ?? m.videoMessage?.caption
        ?? m.documentMessage?.caption
        ?? ''
    const tipe = m.imageMessage ? '[gambar] '
        : m.videoMessage ? '[video] '
        : m.audioMessage ? '[audio] '
        : m.stickerMessage ? '[stiker] '
        : m.documentMessage ? `[${m.documentMessage.fileName ?? 'dokumen'}] `
        : m.stickerPackMessage ? '[pack stiker] '
        : ''
    const teks = String(isi ?? '').replace(/\s+/g, ' ').trim()
    return (tipe + teks).slice(0, 80)
}

export default { daftarPesan, ambilPesan, decodePesan, teksSingkat }

/** Buka pembungkus (viewOnce/ephemeral/documentWithCaption/sticker bersuara/...). */
function bukaPembungkus(m) {
    let x = m
    for (let i = 0; i < 6; i++) {
        const dalam = x?.viewOnceMessage?.message
            ?? x?.viewOnceMessageV2?.message
            ?? x?.viewOnceMessageV2Extension?.message
            ?? x?.ephemeralMessage?.message
            ?? x?.documentWithCaptionMessage?.message
            ?? x?.editedMessage?.message
            ?? x?.deviceSentMessage?.message
            ?? x?.associatedChildMessage?.message
            ?? x?.audioStickerMessage?.message
            ?? x?.lottieStickerMessage?.message
        if (!dalam) break
        x = dalam
    }
    return x
}

/** Bandingkan tipe media dari dua proto message (imageMessage/videoMessage/...). */
function tipeMedia(m) {
    for (const k of ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage', 'extendedTextMessage', 'conversation']) {
        if (m?.[k]) return k === 'conversation' ? 'extendedTextMessage' : k
    }
    return ''
}

/**
 * Cari pesan STATUS di DB berdasarkan quote (bukan message_id, karena id di
 * quote status (`AC…`) BEDA namespace dengan id yang tersimpan (`3EB0…`/`A5…`)).
 * Strategi: tipe media sama + (caption/teks sama ATAU mediaKey sama) +
 * timestamp terdekat SEBELUM pesan balasan, maksimal `maksUmurJam`.
 * @param {object} quotedMessage proto quotedMessage dari contextInfo
 * @param {{participant?:string, waktu?:number, maksUmurJam?:number}} opsi
 */
export function cariStatusDariQuote(quotedMessage, { participant = '', waktu = Date.now(), maksUmurJam = 24 } = {}) {
    if (!quotedMessage) return null
    const db = bukaDb()
    if (!db) return null
    try {
        const batas = Number(waktu) - Math.max(1, Number(maksUmurJam) || 24) * 3600 * 1000
        const rows = db.prepare(`
            SELECT message_id, sender_jid, timestamp_ms, message_bytes
            FROM mailbox_messages
            WHERE thread_jid LIKE '%broadcast%' AND timestamp_ms >= ? AND timestamp_ms <= ?
            ORDER BY timestamp_ms DESC LIMIT 500
        `).all(batas, Number(waktu) || Date.now())

        const tipe = tipeMedia(bukaPembungkus(quotedMessage))
        const teksQuote = String(quotedMessage?.extendedTextMessage?.text ?? '')
        const mkQuote = quotedMessage?.[tipe]?.mediaKey
        const mkB64 = mkQuote ? Buffer.from(mkQuote).toString('base64') : ''
        const bare = String(participant || '').replace(/\D/g, '')

        // Dua tingkat: KETAT (tipe + isi/mediaKey sama) lalu LONGGAR (tipe + pengirim
        // + waktu terdekat). Status mediaKey-nya beda per penerima, jadi yang ketat
        // sering meleset — yang longgar tetap berguna karena status hampir selalu
        // dibalas beberapa detik setelah dilihat.
        for (const ketat of [true, false]) {
            let terbaik = null
            let jarakTerbaik = Infinity
            for (const r of rows) {
                let m
                try { m = decodePesan(proto, r.message_bytes) } catch { continue }
                if (!m) continue
                m = bukaPembungkus(m)
            if (tipe && tipeMedia(m) !== tipe) continue
                if (bare && r.sender_jid && !String(r.sender_jid).includes(bare)) continue

                if (ketat) {
                    const isi = m[tipe] ?? {}
                    const teksIsi = String(isi?.text ?? '')
                    const mk = isi?.mediaKey ? Buffer.from(isi.mediaKey).toString('base64') : ''
                    const cocokTeks = teksQuote && teksIsi && teksQuote.trim() === teksIsi.trim()
                    const cocokKey = mkB64 && mk && mkB64 === mk
                    if (!cocokTeks && !cocokKey) continue
                }

                const jarak = Math.abs((Number(waktu) || 0) - (Number(r.timestamp_ms) || 0))
                if (jarak < jarakTerbaik) { jarakTerbaik = jarak; terbaik = r }
            }
            if (terbaik) return { ...terbaik, ketat }
        }
        return null
    } catch {
        return null
    } finally {
        try { db.close() } catch {}
    }
}
