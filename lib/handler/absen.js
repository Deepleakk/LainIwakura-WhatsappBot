/**
 * absen.js — sesi ABSEN per grup (owner 2026-12-15).
 *
 * Data di `group.json` → `GroupSettings.absen = { aktif, nama, mulai(ISO), tutup('23:30'), hadir: [{ num, nama, ts }] }`
 *
 * Alur:
 *   `.autoabsen -start:06:00 -name:Pagi`  → nyiapin sesi (auto buka tiap hari, tutup 23:30)
 *   `.addabsen Pagi`                      → buka sesi SEKARANG (manual)
 *   `.hadir`                              → catat hadir (sekali per sesi)
 *   `.stopabsen`                          → tutup sesi + kirim daftar hadir
 *   auto-close 23:30 lewat `cekAbsenTutup()` yang dipanggil tiap menit.
 */
import { getGroup, updateGroup } from './groupfetch.js'
import { cleanId } from './lid-cache.js'

export const JAM_TUTUP_DEFAULT = '23:30'

const pengaturan = (g) => g?.GroupSettings ?? {}

/** Baca sesi absen aktif (atau null). */
export function sesiAbsen(groupJid) {
    const a = pengaturan(getGroup(groupJid)).absen
    return a?.aktif ? a : null
}

/** Buka sesi absen. */
export function bukaAbsen(groupJid, { nama = 'Absen', tutup = JAM_TUTUP_DEFAULT } = {}) {
    const g = getGroup(groupJid)
    const sekarang = new Date()
    const mulai = `${String(sekarang.getHours()).padStart(2, '0')}:${String(sekarang.getMinutes()).padStart(2, '0')}`
    const absen = { aktif: true, nama: String(nama).slice(0, 40), mulai, bukaPada: sekarang.toISOString(), tutup, hadir: [] }
    updateGroup(groupJid, { GroupSettings: { ...pengaturan(g), absen } })
    sesiAktif.set(groupJid, { nama: absen.nama, tutup: absen.tutup })
    return absen
}

/** Tutup sesi → balikin daftar hadir. */
export function tutupAbsen(groupJid) {
    const g = getGroup(groupJid)
    const a = pengaturan(g).absen
    if (!a?.aktif) return null
    updateGroup(groupJid, { GroupSettings: { ...pengaturan(g), absen: { ...a, aktif: false, tutupPada: new Date().toISOString() } } })
    return a
}

/** Catat hadir (sekali per nomor). */
export function catatHadir(groupJid, num, nama = '') {
    const g = getGroup(groupJid)
    const a = pengaturan(g).absen
    if (!a?.aktif) return { ok: false, alasan: 'nggak ada absen yang dibuka' }
    const id = cleanId(num)
    if (!id) return { ok: false, alasan: 'nomor nggak kebaca' }
    if ((a.hadir ?? []).some((h) => cleanId(h.num) === id)) return { ok: false, alasan: 'udah absen', jumlah: a.hadir.length }
    const hadir = [...(a.hadir ?? []), { num: id, nama: String(nama ?? '').slice(0, 40), ts: Date.now() }]
    updateGroup(groupJid, { GroupSettings: { ...pengaturan(g), absen: { ...a, hadir } } })
    return { ok: true, jumlah: hadir.length, hadir }
}

/** Jam sekarang "HH:MM" (WIB). */
export function jamSekarang() {
    const d = new Date(Date.now() + 7 * 3600e3)
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/** Sesi ini sudah lewat jam tutup? */
export function sudahLewatTutup(a, jam = jamSekarang()) {
    if (!a?.tutup) return false
    return jam >= a.tutup
}

export default { sesiAbsen, bukaAbsen, tutupAbsen, catatHadir, jamSekarang, sudahLewatTutup, JAM_TUTUP_DEFAULT }

// ── AUTO-CLOSE 23:30 ────────────────────────────────────────────────────────
/** sesi yang dibuka di proses ini (buat di-cek tiap menit) */
const sesiAktif = new Map()
let tick = null

/** Tutup sesi yang udah lewat jam tutup + kirim daftar (teks). */
export function cekTutupAbsen(client, sesiMap = sesiAktif) {
    for (const [jid, info] of sesiMap) {
        const a = sesiAbsen(jid)
        if (!a) { sesiMap.delete(jid); continue }
        if (!sudahLewatTutup(a)) continue
        const ditutup = tutupAbsen(jid)
        sesiMap.delete(jid)
        const hadir = ditutup?.hadir ?? []
        const teks = `📋 *${ditutup?.nama ?? 'Absen'}* ditutup otomatis (${a.tutup})\n` +
            (hadir.length
                ? `👥 ${hadir.length} peserta:\n` + hadir.map((h, i) => `${i + 1}. ${h.nama || h.num}`).join('\n')
                : 'nggak ada yang hadir')
        client?.message?.send?.(jid, { conversation: teks }).catch(() => {})
    }
    return sesiMap.size
}

/** Nyalain pengecekan tiap menit (dipanggil sekali dari socket). */
export function mulaiCekAbsen(client) {
    if (tick) return false
    tick = setInterval(() => {
        try { cekTutupAbsen(client) } catch { /* diem */ }
    }, 60 * 1000)
    tick.unref?.()
    return true
}

export { sesiAktif }
