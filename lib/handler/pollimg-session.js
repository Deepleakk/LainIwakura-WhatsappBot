/**
 * pollimg-session.js — mode "kirim foto langsung" buat `.pollimg`.
 *
 * Alur (tanpa nyari URL):
 *   1. `'pollimg <judul>`            → mulai sesi buat chat itu
 *   2. user kirim/balas FOTO (caption = nama opsi) → otomatis ke-kumpulin
 *   3. `'pollimg done`               → poll bergambar dikirim
 *      `'pollimg cancel`             → batal
 *
 * State disimpan di memori per chat (TTL 10 menit, maks 12 opsi).
 */
import { MAX_OPSI } from './imagepoll.js'

const TTL_MS = 10 * 60 * 1000
const sesi = new Map() // chatJid -> { judul, opsi: [{nama, buffer}], at }
const pending = new Map() // chatJid -> Promise koleksi terakhir (biar `done` ga balapan)

const sekarang = () => Date.now()

export function mulaiSesi(jid, judul) {
    sesi.set(String(jid), { judul: String(judul ?? ''), opsi: [], at: sekarang() })
    return sesi.get(String(jid))
}

export function sesiAktif(jid) {
    const s = sesi.get(String(jid))
    if (!s) return null
    if (sekarang() - s.at > TTL_MS) {
        sesi.delete(String(jid))
        return null
    }
    return s
}

export function batalSesi(jid) {
    return sesi.delete(String(jid))
}

export function tambahOpsi(jid, { nama, buffer }) {
    const s = sesiAktif(jid)
    if (!s) return { ok: false, alasan: 'ga ada sesi aktif' }
    if (!buffer?.length) return { ok: false, alasan: 'buffer kosong' }
    if (s.opsi.length >= MAX_OPSI) return { ok: false, alasan: `maksimal ${MAX_OPSI} opsi` }
    s.opsi.push({ nama: String(nama ?? '').trim() || `Gambar ${s.opsi.length + 1}`, buffer })
    s.at = sekarang()
    return { ok: true, jumlah: s.opsi.length }
}

/** pesan ini gambar? (imageMessage / viewOnce image) */
export function apakahGambar(msg) {
    const t = String(msg?.type ?? '').toLowerCase()
    if (t.startsWith('image')) return true
    const m = msg?.message ?? {}
    return !!(m.imageMessage || m.viewOnceMessage?.message?.imageMessage || m.viewOnceMessageV2?.message?.imageMessage)
}

/** tunggu semua pengumpulan foto yang masih jalan di chat ini */
export async function tungguKoleksi(jid) {
    const p = pending.get(String(jid))
    if (p) await p.catch(() => {})
}

/**
 * Dipanggil message-handler buat SEMUA pesan. Kalau chat ini lagi sesi
 * `.pollimg` dan pesannya gambar → otomatis jadi opsi poll.
 * (Di-chain per chat biar urut & `done` bisa nunggu.)
 */
export function kumpulkanPesan(msg) {
    const jid = String(msg?.from ?? '')
    const prev = pending.get(jid) ?? Promise.resolve()
    const next = prev.catch(() => {}).then(() => prosesKumpul(msg)).catch(() => null)
    pending.set(jid, next)
    return next
}

async function prosesKumpul(msg) {
    const s = sesiAktif(msg?.from)
    if (!s) return null
    if (!apakahGambar(msg)) return null
    try {
        const buffer = await msg.download()
        const caption = String(msg.body ?? '').trim()
        const nama = caption && !msg.isCmd ? caption : `Gambar ${s.opsi.length + 1}`
        const hasil = tambahOpsi(msg.from, { nama, buffer })
        await msg.react?.(hasil.ok ? '📸' : '⚠️').catch?.(() => {})
        if (hasil.ok) {
            await msg.reply?.(`📸 Opsi ${hasil.jumlah}: *${nama}* (kirim foto lagi atau \`'pollimg done\`)`).catch?.(() => {})
        } else {
            await msg.reply?.(`⚠️ ${hasil.alasan}`).catch?.(() => {})
        }
        return hasil
    } catch (err) {
        await msg.react?.('❌').catch?.(() => {})
        return { ok: false, alasan: err?.message ?? String(err) }
    }
}
