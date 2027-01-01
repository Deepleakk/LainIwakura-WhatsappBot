/**
 * media-worker-pool.js — pool CHILD PROCESS buat kerjaan berat (sharp/canvas/resvg/...).
 *
 * KENAPA CHILD PROCESS, BUKAN WORKER THREAD (diukur di device ini, lihat
 * agent-helper/media-worker-notes.md):
 *  - Worker thread: worker yang sudah me-load libvips + Skia bikin RSS proses
 *    naik ~37 → ~116 MB, dan setelah terminate() + gc cuma turun jadi ~113 MB.
 *    /proc/self/maps main tetap nyimpen libvips 4 baris + skia 4 baris. Sebabnya
 *    worker itu THREAD: dlopen native addon itu process-wide dan ga di-unload
 *    pas thread-nya keluar.
 *  - Child process: saat anak hidup & sudah load libvips + Skia, RSS main TETAP
 *    ~37 MB dan maps main 0 baris libvips/skia. Setelah anak di-SIGKILL, main
 *    tetap ~37 MB. Bonus: segfault Skia cuma ngebunuh anak, bukan bot.
 *  - Waktu siap setara (child ~5,6 dtk vs worker ~5,3 dtk buat load lib yang sama).
 *
 * API PUBLIK (kontrak buat tim migrasi & restart-manager — JANGAN diubah):
 *   jalankanMedia(op, payload, opts = { timeoutMs }) -> hasil job
 *   setPoolOptions({ maxWorker, idleKillMs, maxJobPerWorker, jobTimeoutMs, warm })
 *   statusPool()   -> { hidup, sibuk, antre, totalJob, workerDibunuh, idleMs, memoriMB, ... }
 *   matikanPool(alasan = 'manual')
 *   panaskanPool()
 * Error code: EOP, EPAYLOAD, EJOB, ETIMEOUT, EWORKERMATI, EPOOLMATI.
 * State di `globalThis.__lainiwakuraMediaPool` (anti dobel kalau modul di-import 2x).
 */
import { fork } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const KUNCI = '__lainiwakuraMediaPool'
const JALUR_ANAK = fileURLToPath(new URL('../worker/media-child.js', import.meta.url))
const GRACE_BERHENTI_MS = 500

const OPSI_DEFAULT = {
    maxWorker: 1,
    // OWNER 2026-12-18: "8 menit setelah lama user ga bikin sticker dll baru di kill".
    // Timer ini dipasang ULANG tiap job selesai (pasangTimerIdle) dan dimatikan
    // waktu job diambil, jadi artinya "8 menit setelah job TERAKHIR", bukan
    // "8 menit setelah boot" — anak yang masih kerja nggak bakal dibunuh.
    idleKillMs: 8 * 60_000,  // tiap anak nahan ~50-70 MB pas lib-nya kepasang
    maxJobPerWorker: 100,    // rotate: tentuin kapan anak diganti (sekaligus benerin RSS)
    jobTimeoutMs: 30_000,
    // OWNER 2026-12-18: "awal bot run anggap aja belum import apa apa".
    // warm:false = TIDAK ada anak/import berat waktu boot; anak baru lahir pas
    // job pertama (bayar ~1,8 dtk sekali), lalu ditahan sampai idle-kill.
    warm: false,
}

/** state global (lihat KUNCI) */
const P = (globalThis[KUNCI] ??= {})
P.opts = { ...OPSI_DEFAULT, ...(P.opts || {}) }
P.workers ??= []
P.antre ??= []
P.seq ??= 0
P.totalJob ??= 0
P.workerDibunuh ??= 0
P.terakhirSelesai ??= 0
P.mati ??= false
P.matiProses ??= null
P.warmSudah ??= false

function bikinError(pesan, kode, stack) {
    const err = new Error(pesan)
    if (kode) err.code = kode
    if (stack) err.stack = `${pesan}\n--- child ---\n${stack}`
    return err
}

function rssMb() {
    return Math.round(process.memoryUsage().rss / 1048576)
}

/** RSS anak (MB) — dibaca dari /proc, null kalau ga kebaca (bukan Linux) */
function rssAnakMb(anak) {
    if (!anak?.pid) return null
    try {
        const m = readFileSync(`/proc/${anak.pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)\s+kB/)
        return m ? Math.round(Number(m[1]) / 1024) : null
    } catch {
        return null
    }
}

/** Buffer balik dari IPC advanced-serialization datengnya Uint8Array — balikin jadi Buffer */
function normalkanHasil(hasil) {
    if (hasil instanceof Uint8Array && !Buffer.isBuffer(hasil)) {
        return Buffer.from(hasil.buffer, hasil.byteOffset, hasil.byteLength)
    }
    return hasil
}

/** teruskan stdout/stderr anak ke console parent dengan prefix biar error anak kelihatan */
function sambungOutput(stream, jenis) {
    if (!stream) return
    let sisa = ''
    const tulis = (baris) => { if (baris.trim()) console[jenis](`[media] ${baris}`) }
    stream.setEncoding?.('utf8')
    stream.on('data', (potongan) => {
        sisa += potongan
        const baris = sisa.split('\n')
        sisa = baris.pop()
        baris.forEach(tulis)
    })
    stream.on('end', () => { tulis(sisa); sisa = '' })
}

function hapusSlot(slot) {
    const i = P.workers.indexOf(slot)
    if (i >= 0) P.workers.splice(i, 1)
}

function bersihkanTimerIdle(slot) {
    if (slot.timerIdle) {
        clearTimeout(slot.timerIdle)
        slot.timerIdle = null
    }
}

/**
 * Flag Node yang boleh diwariskan ke anak.
 *
 * PENTING — pernah kejadian fork bomb (2026-12-07): `fork()` mewarisi
 * `process.execArgv`, dan kalau induknya dijalankan lewat `node -e "<script>"`,
 * execArgv-nya `['-e', '<script>']`. Anaknya jadi jalanin ulang SCRIPT INDUK
 * (bukan media-child.js) → tiap anak adalah pool baru → ngelahirin anak lagi →
 * ratusan proses, HP ngeleg. Karena itu sekarang HANYA flag `--...` yang aman
 * yang diwariskan; `-e`/`--eval`/`--print`/`--input-type` beserta nilainya
 * (entri non-`--`) DIBUANG.
 */
const EXEC_ARGV_AMAN = process.execArgv.filter(
    (a) => a.startsWith('--') && !/^--(eval|print|input-type)\b/.test(a)
)

function spawnWorker() {
    const anak = fork(JALUR_ANAK, [], {
        // serialization advanced: Buffer/TypedArray lewat IPC utuh (ga korup)
        serialization: 'advanced',
        // index 3 = channel IPC; stdout/stderr di-pipe biar bisa kita prefix
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        // cuma flag aman (lihat EXEC_ARGV_AMAN) — jangan pernah warisin eval flag
        execArgv: EXEC_ARGV_AMAN,
    })
    const slot = { anak, sibuk: false, tugas: null, jumlahJob: 0, mati: false, timerIdle: null, keluar: null }
    slot.keluar = new Promise((r) => { slot._selesaiKeluar = r })
    anak.on('message', (pesan) => terimaPesan(slot, pesan))
    anak.on('error', (err) => tumbang(slot, err))
    anak.on('exit', (kode, sinyal) => {
        slot._selesaiKeluar?.()
        if (!slot.mati) tumbang(slot, bikinError(`child keluar sendiri (exit ${kode}${sinyal ? `, sinyal ${sinyal}` : ''})`, 'EWORKERMATI'))
    })
    sambungOutput(anak.stdout, 'log')
    sambungOutput(anak.stderr, 'error')
    // anak nganggur jangan nahan proses parent exit; dia keluar sendiri pas IPC putus
    anak.unref?.()
    P.workers.push(slot)
    return slot
}

/** Anak mati/crash: tolak job yang jalan, buang slot, respawn kalau masih ada antrean */
function tumbang(slot, err) {
    if (slot.mati) return
    slot.mati = true
    bersihkanTimerIdle(slot)
    const tugas = slot.tugas
    slot.tugas = null
    slot.sibuk = false
    hapusSlot(slot)
    if (tugas) {
        clearTimeout(tugas.timer)
        tugas.reject(bikinError(`child mati pas ngerjain ${tugas.op}: ${err?.message || err}`, 'EWORKERMATI'))
    }
    pompa()
}

/** Bunuh satu anak (idle-kill / rotate / timeout / matikanPool) */
async function bunuhSlot(slot, alasan, { halus = false } = {}) {
    if (slot.mati) return
    slot.mati = true
    bersihkanTimerIdle(slot)
    hapusSlot(slot)
    P.workerDibunuh++
    slot.anak.ref?.() // biar event 'exit'-nya kebaca sampai kelar
    const keluar = slot.keluar ?? Promise.resolve()
    if (halus && slot.anak.connected) {
        // jalur bersih: minta anak keluar sendiri, SIGKILL cuma kalau dia ngeyel
        const paksa = setTimeout(() => { try { slot.anak.kill('SIGKILL') } catch { /* udah mati */ } }, GRACE_BERHENTI_MS)
        paksa.unref?.()
        try { slot.anak.send({ op: '_berhenti' }) } catch { try { slot.anak.kill('SIGKILL') } catch { /* noop */ } }
        await keluar
        clearTimeout(paksa)
    } else {
        try { slot.anak.kill('SIGKILL') } catch { /* udah mati */ }
        await keluar
    }
    slot.alasanBunuh = alasan
}

/** Send gagal (payload ga bisa di-serialize / channel putus): job-nya gagal, anak tetap hidup */
function bebaskan(slot, tugas, err) {
    if (slot.tugas !== tugas) return
    clearTimeout(tugas.timer)
    slot.tugas = null
    slot.sibuk = false
    tugas.reject(bikinError(`payload ${tugas.op} ga bisa dikirim ke child: ${err?.message || err}`, 'EPAYLOAD'))
    slot.anak.unref?.()
    pasangTimerIdle(slot)
}

function kirim(slot, tugas) {
    slot.sibuk = true
    slot.tugas = tugas
    tugas.slot = slot
    slot.anak.ref?.() // selama ada job, anak boleh nahan proses hidup
    const ms = Number(tugas.opts?.timeoutMs) > 0 ? Number(tugas.opts.timeoutMs) : P.opts.jobTimeoutMs
    tugas.timer = setTimeout(() => waktuHabis(slot, tugas), ms)
    tugas.timer.unref?.()
    try {
        // callback-nya async: error kirim baru dateng lewat situ
        slot.anak.send({ id: tugas.id, op: tugas.op, payload: tugas.payload }, (err) => {
            if (!err) return
            bebaskan(slot, tugas, err)
            pompa()
        })
    } catch (err) {
        // function/symbol dkk ditolak SINKRON sama serialization advanced
        bebaskan(slot, tugas, err)
    }
}

function waktuHabis(slot, tugas) {
    if (slot.tugas !== tugas) return
    slot.tugas = null
    slot.sibuk = false
    const detik = Math.round((Number(tugas.opts?.timeoutMs) || P.opts.jobTimeoutMs) / 1000)
    tugas.reject(bikinError(`job ${tugas.op} timeout >${detik} dtk — anak dianggap rusak, di-SIGKILL`, 'ETIMEOUT'))
    P.totalJob++
    P.terakhirSelesai = Date.now()
    // anak yang hang ga bisa dipercaya lagi → SIGKILL + respawn
    void bunuhSlot(slot, 'timeout')
    pompa()
}

function terimaPesan(slot, pesan) {
    const tugas = slot.tugas
    if (!tugas || (pesan?.id !== undefined && pesan.id !== tugas.id)) return // pesan nyasar/duplikat
    clearTimeout(tugas.timer)
    slot.tugas = null
    slot.sibuk = false
    slot.jumlahJob++
    P.totalJob++
    P.terakhirSelesai = Date.now()
    if (pesan?.ok) tugas.resolve(normalkanHasil(pesan.hasil))
    else tugas.reject(bikinError(`job ${tugas.op} gagal: ${pesan?.error?.message || 'tanpa pesan'}`, 'EJOB', pesan?.error?.stack))

    if (P.opts.maxJobPerWorker > 0 && slot.jumlahJob >= P.opts.maxJobPerWorker) {
        // rotate — ganti anak baru biar sampah JS + registry ESM di dalamnya ga numpuk
        void bunuhSlot(slot, 'rotate')
    } else {
        slot.anak.unref?.()
        pasangTimerIdle(slot)
    }
    pompa()
}

function pasangTimerIdle(slot) {
    bersihkanTimerIdle(slot)
    const ms = Number(P.opts.idleKillMs)
    if (!(ms > 0)) return // 0 / negatif = idle-kill dimatiin
    slot.timerIdle = setTimeout(() => {
        slot.timerIdle = null
        if (slot.mati || slot.sibuk || slot.tugas) return
        if (P.antre.length > 0) { pompa(); return } // ada antrean, jangan dibunuh
        // idle-kill = satu-satunya momen RSS beneran balik (anak mati → ~50-70 MB lepas)
        void bunuhSlot(slot, 'idle')
    }, ms)
    slot.timerIdle.unref?.() // jangan nahan proses exit
}

/**
 * Ambil job dari antrean FIFO selama masih ada anak (atau slot anak baru).
 * Dipanggil tiap ada perubahan state: job masuk, job selesai, anak mati.
 */
function pompa() {
    if (P.mati) return
    const maxWorker = Math.max(1, Number(P.opts.maxWorker) || 1)
    while (P.antre.length > 0) {
        let slot = P.workers.find((s) => !s.mati && !s.sibuk && !s.tugas)
        if (!slot) {
            if (P.workers.length >= maxWorker) break // semua sibuk → tunggu FIFO
            slot = spawnWorker()
        }
        bersihkanTimerIdle(slot)
        kirim(slot, P.antre.shift())
    }
}

/**
 * Jalanin satu job di child process.
 * @param {string} op nama job di registry (lib/worker/jobs/index.js)
 * @param {any} payload harus bisa di-serialize IPC (Buffer/TypedArray/string/number/objek biasa)
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<any>} hasil job (Buffer masuk sebagai Buffer)
 */
export async function jalankanMedia(op, payload, opts = {}) {
    if (typeof op !== 'string' || !op) throw bikinError('op harus string nama job', 'EOP')
    return new Promise((resolve, reject) => {
        P.antre.push({ id: ++P.seq, op, payload, opts: opts || {}, resolve, reject, timer: null, slot: null })
        pompa()
    })
}

/** Ubah opsi pool (sebagian aja boleh). Opsi lama yang ga disebut tetap. */
export function setPoolOptions(baru = {}) {
    const lama = { ...P.opts }
    P.opts = { ...P.opts, ...baru }
    if (P.opts.maxWorker < 1) P.opts.maxWorker = 1
    // idleKillMs berubah → pasang ulang timer anak yang lagi nganggur
    for (const slot of P.workers) {
        if (!slot.sibuk && !slot.tugas && !slot.mati) pasangTimerIdle(slot)
    }
    // maxWorker diturunin → bunuh slot nganggur yang kelebihan
    const maxWorker = Math.max(1, Number(P.opts.maxWorker) || 1)
    const nganggur = P.workers.filter((s) => !s.mati && !s.sibuk && !s.tugas)
    while (P.workers.filter((s) => !s.mati).length > maxWorker && nganggur.length > 0) {
        void bunuhSlot(nganggur.pop(), 'maxWorker-turun')
    }
    if (P.opts.warm && lama.warm === false) void panaskanPool()
    return { ...P.opts }
}

/**
 * Ringkasan kondisi pool.
 *  - memoriMB     = RSS proses PARENT (anak ga kehitung — justru itu intinya)
 *  - memoriAnakMB = total RSS anak (dari /proc, null kalau ga kebaca)
 *  - pidAnak      = pid anak yang hidup (buat diagnosa/tes)
 */
export function statusPool() {
    const hidupSlot = P.workers.filter((s) => !s.mati)
    const hidup = hidupSlot.length
    const sibuk = hidupSlot.filter((s) => s.sibuk).length
    const rssAnak = hidupSlot.map((s) => rssAnakMb(s.anak)).filter((n) => typeof n === 'number')
    return {
        hidup,
        sibuk,
        antre: P.antre.length,
        totalJob: P.totalJob,
        workerDibunuh: P.workerDibunuh,
        idleMs: hidup > 0 && sibuk < hidup && P.terakhirSelesai ? Date.now() - P.terakhirSelesai : 0,
        memoriMB: rssMb(),
        memoriAnakMB: rssAnak.length ? rssAnak.reduce((a, b) => a + b, 0) : null,
        pidAnak: hidupSlot.map((s) => s.anak.pid).filter(Boolean),
        opsi: { ...P.opts },
    }
}

/**
 * Matiin semua anak (buat shutdown / turunin RSS sekarang). Ini yang bikin
 * ~50-70 MB lib native beneran lepas dari mesin (bukan cuma heap thread).
 * Job yang lagi jalan di-reject (EPOOLMATI). Job yang masih ngantre TETAP
 * dilayani: begitu anak-anak keluar, pool spawn ulang otomatis.
 */
export async function matikanPool(alasan = 'manual') {
    if (P.matiProses) return P.matiProses
    P.mati = true
    P.matiProses = (async () => {
        const slots = P.workers.slice()
        for (const slot of slots) {
            const tugas = slot.tugas
            if (!tugas) continue
            clearTimeout(tugas.timer)
            slot.tugas = null
            slot.sibuk = false
            tugas.reject(bikinError(`pool dimatikan (${alasan}) pas ngerjain ${tugas.op}`, 'EPOOLMATI'))
        }
        await Promise.all(slots.map((s) => bunuhSlot(s, alasan, { halus: true })))
        P.mati = false
        pompa() // job yang dateng/ngantre selama matikanPool dilayani di sini
        return statusPool()
    })()
    try {
        return await P.matiProses
    } finally {
        P.matiProses = null
    }
}

/** Spawn anak lebih awal (dipanggil pas idle / habis boot) biar job pertama cepet. */
export async function panaskanPool() {
    if (P.matiProses) await P.matiProses.catch(() => {})
    const target = Math.max(1, Number(P.opts.maxWorker) || 1)
    const hidup = P.workers.filter((s) => !s.mati).length
    for (let i = hidup; i < target; i++) {
        pasangTimerIdle(spawnWorker())
    }
    return statusPool()
}

// warm: spawn duluan waktu modul di-import (entry anak-nya enteng — modul berat
// baru di-load pas ada job). `setPoolOptions({ warm: false })` buat matiin.
if (P.opts.warm && !P.warmSudah) {
    P.warmSudah = true
    void panaskanPool()
}
