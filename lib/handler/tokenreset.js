/**
 * tokenreset.js — reset Token harian (config `Settings.Token.DailyReset` +
 * `Settings.TokenResetTime`, mis. "00:00").
 *
 * Kenapa modul ini ada: sebelumnya `TokenResetTime` CUMA dipakai buat nampilin
 * teks di pesan "Token kamu habis. Reset jam <HH:MM>" — tidak ada kode yang
 * benar-benar me-reset apa pun, dan `DailyReset` tidak dibaca siapa pun. Jadi
 * token user habis sekali = habis selamanya. Modul ini nutup lubang itu.
 *
 * Perilaku:
 *  - Tanggal reset disimpan di `database/token-reset.json` ({"last":"YYYY-MM-DD"}),
 *    jadi TIDAK reset dobel dalam sehari walau proses restart berkali-kali.
 *  - CATCH-UP: kalau bot mati melewati jam reset, begitu nyala lagi langsung
 *    di-reset sekali pada hari itu.
 *  - Reset = kembalikan Token tiap user ke jatah tier-nya:
 *      Premium  → Settings.Token.Premium (default 1500)
 *      Owner    → Settings.Token.Owner   (default -1 = unlimited)
 *      User     → Settings.Token.User    (default 1000)
 *  - Kalau `DailyReset` false atau `TokenResetTime` kotak → modul ini pasif.
 *
 * Semua timer `unref()` (tidak menahan shutdown) dan state disimpan di
 * globalThis supaya tidak dobel saat modul ke-import ulang.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { getConfig } from './session-config.js'
import { getAll, saveAll } from './lid-cache.js'
import { logError, logWarn } from './log.js'

const STATE_KEY = '__lainiwakuraTokenReset'
const FILE = join(process.cwd(), 'database', 'token-reset.json')
const TICK_MS = 30_000

/** Baca setelan token dari config sesi aktif (aman kalau config rusak). */
export function bacaSetelanToken(cfg = null) {
    const s = (cfg ?? getConfig())?.ConfigBot?.Settings ?? {}
    const t = s.Token ?? {}
    return {
        aktif: t.DailyReset === true,
        jamReset: String(s.TokenResetTime ?? '00:00').trim(),
        jumlah: {
            user: Number.isFinite(Number(t.User)) ? Number(t.User) : 1000,
            premium: Number.isFinite(Number(t.Premium)) ? Number(t.Premium) : 1500,
            owner: Number.isFinite(Number(t.Owner)) ? Number(t.Owner) : -1
        }
    }
}

/**
 * Jam reset hari ini dalam bentuk Date lokal, atau null kalau format jam tidak valid.
 * `hhmm` = "HH:MM" (00:00 - 23:59).
 */
export function jamResetHariIni(hhmm, now = new Date()) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim())
    if (!m) return null
    const jam = Number(m[1])
    const menit = Number(m[2])
    if (!(jam >= 0 && jam <= 23) || !(menit >= 0 && menit <= 59)) return null
    const d = new Date(now.getTime())
    d.setHours(jam, menit, 0, 0)
    return d
}

/** Tanda tanggal lokal "YYYY-MM-DD" (dipakai sebagai penanda reset terakhir). */
export function tanggalLokal(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Apakah reset perlu dijalankan sekarang? (fungsi murni, gampang dites) */
export function perluReset({ now = new Date(), hhmm = '00:00', lastRun = '', aktif = true } = {}) {
    if (!aktif) return { perlu: false, alasan: 'DailyReset mati' }
    const jadwal = jamResetHariIni(hhmm, now)
    if (!jadwal) return { perlu: false, alasan: 'format TokenResetTime tidak valid: ' + hhmm }
    if (now.getTime() < jadwal.getTime()) return { perlu: false, alasan: 'belum waktunya' }
    const hariIni = tanggalLokal(now)
    if (lastRun === hariIni) return { perlu: false, alasan: 'sudah reset hari ini' }
    return { perlu: true, alasan: lastRun ? 'catch-up (terlewat ' + lastRun + ')' : 'reset pertama' }
}

function bacaState() {
    try {
        if (!existsSync(FILE)) return { last: '' }
        const j = JSON.parse(readFileSync(FILE, 'utf8'))
        return { last: String(j?.last ?? '') }
    } catch { return { last: '' } }
}

function tulisState(last) {
    try {
        mkdirSync(dirname(FILE), { recursive: true })
        writeFileSync(FILE, JSON.stringify({ last, pada: new Date().toISOString() }, null, 2))
    } catch (err) { logWarn('tokenreset: gagal simpan penanda reset', err) }
}

/**
 * Jalankan reset Token sekali. Mengembalikan ringkasan { direset, last }.
 * Aman kalau database user masih kosong (0 baris → direset 0).
 */
export function jalankanResetToken({ cfg = null, now = new Date(), file = FILE } = {}) {
    const setelan = bacaSetelanToken(cfg)
    const rows = getAll()
    let direset = 0
    for (const e of rows) {
        if (!e || typeof e !== 'object') continue
        // jatah per tier
        const jatah = e.Premium === true
            ? setelan.jumlah.premium
            : (e.owner === true ? setelan.jumlah.owner : setelan.jumlah.user)
        if (e.Token !== jatah) { e.Token = jatah; direset++ }
        else if (e.Token === undefined) { e.Token = jatah; direset++ }
    }
    if (rows.length > 0) {
        try { saveAll(rows) } catch (err) { logError('tokenreset: gagal simpan', err) }
    }
    const last = tanggalLokal(now)
    try {
        if (file === FILE) tulisState(last)
        else { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify({ last })) }
    } catch { /* best effort */ }
    return { direset, total: rows.length, last }
}

/** Cek sekali sekarang (dipakai timer & catch-up saat boot). */
export function cekDanReset(opts = {}) {
    const setelan = bacaSetelanToken(opts.cfg)
    const { last } = bacaState()
    const putusan = perluReset({
        now: opts.now ?? new Date(),
        hhmm: setelan.jamReset,
        lastRun: last,
        aktif: setelan.aktif
    })
    if (!putusan.perlu) return { ...putusan, direset: 0 }
    const hasil = jalankanResetToken(opts)
    return { ...putusan, ...hasil }
}

/**
 * Pasang timer reset harian + catch-up. Dipanggil sekali dari index.js.
 * Idempoten: kalau sudah terpasang (globalThis), tidak memasang timer kedua.
 */
export function mulaiTokenReset() {
    if (globalThis[STATE_KEY]) return globalThis[STATE_KEY]
    const state = { timer: null, terakhir: null }
    globalThis[STATE_KEY] = state

    const tick = () => {
        try {
            const hasil = cekDanReset()
            if (hasil.perlu) {
                state.terakhir = hasil
                console.log(`🪙 Token direset (${hasil.alasan}) — ${hasil.direset} user diperbarui`)
            }
        } catch (err) { logError('tokenreset tick', err) }
    }

    // catch-up langsung saat boot (kalau jam reset hari ini sudah lewat)
    tick()
    const t = setInterval(tick, TICK_MS)
    if (typeof t.unref === 'function') t.unref()
    state.timer = t
    return state
}

/** Status buat diagnosa/debug. */
export function statusTokenReset(cfg = null) {
    const setelan = bacaSetelanToken(cfg)
    const { last } = bacaState()
    return {
        aktif: setelan.aktif,
        jamReset: setelan.jamReset,
        jadwalValid: jamResetHariIni(setelan.jamReset) !== null,
        jatah: setelan.jumlah,
        lastRun: last || null,
        timerTerpasang: !!globalThis[STATE_KEY]?.timer
    }
}

export default { mulaiTokenReset, cekDanReset, jalankanResetToken, perluReset, statusTokenReset, jamResetHariIni, tanggalLokal, bacaSetelanToken }
