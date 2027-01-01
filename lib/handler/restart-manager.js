/**
 * restart-manager.js — manajer RESTART PROSES (bukan re-import socket).
 *
 * Kenapa: `process.emit('lainiwakura:restart')` cuma re-import lib/socket.js
 * + boot() — registry ESM proses ga pernah dikosongin, jadi memori modul
 * nempel terus. Modul ini yang minta proses BARU: anak exit code 75 →
 * launcher di index.js nge-spawn ulang.
 *
 * Kebijakan (semua bisa di-override env, nilai 0 = matikan trigger):
 *   1. idle          — RESTART_IDLE_MS      (default 20 menit) → restart
 *   2. RSS lunak     — RSS_LIMIT_MB         (default 450) → tunggu idle
 *                      RSS_IDLE_MIN_MS      (default 2 menit)
 *                      RSS_FORCE_MS         (default 15 menit, paksa walau sibuk)
 *   3. RSS keras     — RSS_HARD_LIMIT_MB    (default 650) → segera walau sibuk
 *   4. jadwal        — UPTIME_RESTART_MS    (default 12 jam) → eksekusi saat idle
 *   5. manual        — ;;restartfull / ;;restartp
 *   Cadence: RSS_CHECK_MS (5 menit), RESTART_TICK_MS (30 detik).
 *
 * Keputusan restart dipisah ke `putuskanRestart()` (fungsi murni) biar bisa
 * dites tanpa benar-benar keluar proses — lihat agent-helper/mock-restartmanager.test.mjs.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { logWarn } from './log.js'

export const KODE_RESTART = 75

export const KEBIJAKAN_DEFAULT = Object.freeze({
    idleRestartMs: 20 * 60 * 1000,
    rssLimitMB: 450,
    rssHardLimitMB: 650,
    uptimeRestartMs: 12 * 60 * 60 * 1000,
    rssCheckMs: 5 * 60 * 1000,
    rssIdleMinMs: 2 * 60 * 1000,
    rssForceMs: 15 * 60 * 1000,
    tickMs: 30 * 1000
})

const ENV_KEBIJAKAN = {
    idleRestartMs: 'RESTART_IDLE_MS',
    rssLimitMB: 'RSS_LIMIT_MB',
    rssHardLimitMB: 'RSS_HARD_LIMIT_MB',
    uptimeRestartMs: 'UPTIME_RESTART_MS',
    rssCheckMs: 'RSS_CHECK_MS',
    rssIdleMinMs: 'RSS_IDLE_MIN_MS',
    rssForceMs: 'RSS_FORCE_MS',
    tickMs: 'RESTART_TICK_MS'
}

// Env malloc sama kayak launcher index.js (dipakai kalau harus spawn detached).
const MALLOC_ENV = {
    MALLOC_ARENA_MAX: '2',
    MALLOC_TRIM_THRESHOLD_: '65536',
    MALLOC_MMAP_THRESHOLD_: '131072'
}

const FILE_NOTA_DEFAULT = join(process.cwd(), 'database', 'restart-notice.json')

function angka(nilai, bawaan) {
    if (nilai === undefined || nilai === null || nilai === '') return bawaan
    const n = Number(nilai)
    return Number.isFinite(n) && n >= 0 ? n : bawaan
}

/** Baca kebijakan dari env (undefined → default, angka invalid → default). */
export function bacaKebijakan(env = process.env) {
    const kb = {}
    for (const [kunci, nama] of Object.entries(ENV_KEBIJAKAN)) {
        kb[kunci] = angka(env?.[nama], KEBIJAKAN_DEFAULT[kunci])
    }
    // 0 di cadence bikin timer muter nonstop → balikin ke default
    if (kb.tickMs <= 0) kb.tickMs = KEBIJAKAN_DEFAULT.tickMs
    return kb
}

/**
 * Fungsi keputusan MURNI (tanpa timer/IO) — bisa dites tanpa keluar proses.
 *
 * @param {{idleMs?:number, rssMB?:number, uptimeMs?:number, sibuk?:boolean,
 *          pendingAlasan?:string|null, pendingMs?:number}} sampel
 * @param {object} kebijakan
 * @returns {{aksi:'tidak'|'tandai'|'restart', alasan:string|null, segera:boolean, paksa:boolean}}
 */
export function putuskanRestart(sampel = {}, kebijakan = KEBIJAKAN_DEFAULT) {
    const kb = { ...KEBIJAKAN_DEFAULT, ...kebijakan }
    const idleMs = Math.max(0, Number(sampel.idleMs) || 0)
    const rssMB = Math.max(0, Number(sampel.rssMB) || 0)
    const uptimeMs = Math.max(0, Number(sampel.uptimeMs) || 0)
    const pendingMs = Math.max(0, Number(sampel.pendingMs) || 0)
    const pendingAlasan = sampel.pendingAlasan ?? null
    const sibuk = !!sampel.sibuk

    // 1. RSS keras — jangan peduli sibuk, ini yang bikin OOM kalau ditahan
    if (kb.rssHardLimitMB > 0 && rssMB >= kb.rssHardLimitMB) {
        return { aksi: 'restart', alasan: 'rss-keras', segera: true, paksa: false }
    }

    // 2. permintaan tertunda (RSS lunak / jadwal) + udah cukup nganggur
    if (pendingAlasan && !sibuk && idleMs >= kb.rssIdleMinMs) {
        return { aksi: 'restart', alasan: pendingAlasan, segera: false, paksa: false }
    }

    // 3. idle total (ga ada pesan & ga ada job media)
    if (kb.idleRestartMs > 0 && !sibuk && idleMs >= kb.idleRestartMs) {
        return { aksi: 'restart', alasan: 'idle', segera: false, paksa: false }
    }

    // 4. udah nunggu kelamaan tapi masih sibuk → paksa
    if (pendingAlasan && kb.rssForceMs >= 0 && pendingMs >= kb.rssForceMs) {
        return { aksi: 'restart', alasan: pendingAlasan, segera: true, paksa: true }
    }

    // 5. RSS lunak → tandai, eksekusi pas idle (kalau belum ada yang ditandai)
    if (!pendingAlasan && kb.rssLimitMB > 0 && rssMB >= kb.rssLimitMB) {
        return { aksi: 'tandai', alasan: 'rss-lunak', segera: false, paksa: false }
    }

    // 6. jadwal uptime → tandai, eksekusi pas idle
    if (!pendingAlasan && kb.uptimeRestartMs > 0 && uptimeMs >= kb.uptimeRestartMs) {
        return { aksi: 'tandai', alasan: 'jadwal-uptime', segera: false, paksa: false }
    }

    return { aksi: 'tidak', alasan: null, segera: false, paksa: false }
}

/** Supervised (ada launcher) → exit 75; jalan langsung → spawn detached + exit 0. */
export function putuskanKeluar({ supervised } = {}) {
    return supervised === true || supervised === '1'
        ? { aksi: 'exit', kode: KODE_RESTART }
        : { aksi: 'spawn-detached', kode: 0 }
}

function keMB(byte) {
    return Math.round(Number(byte) / 1048576)
}

function formatDurasi(ms) {
    if (!ms) return 'off'
    const menit = Math.round(ms / 60000)
    if (menit < 60) return `${menit}m`
    return `${(menit / 60).toFixed(menit % 60 ? 1 : 0)}j`
}

function penandaSibuk(s) {
    if (!s || typeof s !== 'object') return false
    if (s.sibuk === true) return true
    if (typeof s.sibuk === 'number' && s.sibuk > 0) return true
    if (typeof s.antre === 'number' && s.antre > 0) return true
    if (typeof s.jalan === 'number' && s.jalan > 0) return true
    if (typeof s.aktif === 'number' && s.aktif > 0) return true
    return false
}

/**
 * Ada job media jalan? Dukung beberapa bentuk: helper di objek pool,
 * statusPool()/status(), angka `sibuk`, atau state mentah
 * globalThis.__lainiwakuraMediaPool ({ workers:[{sibuk,tugas,mati}], antre:[] }).
 */
function poolSibuk(pool) {
    if (!pool) return false
    try {
        if (typeof pool.sibuk === 'function') return !!pool.sibuk()
        if (typeof pool.sedangSibuk === 'function') return !!pool.sedangSibuk()
        if (typeof pool.statusPool === 'function' && penandaSibuk(pool.statusPool())) return true
        if (typeof pool.status === 'function' && penandaSibuk(pool.status())) return true
        if (Array.isArray(pool.workers) && pool.workers.some(s => s && !s.mati && (s.sibuk || s.tugas))) return true
        if (Array.isArray(pool.antre) && pool.antre.length > 0) return true
        if (typeof pool.sibuk === 'boolean') return pool.sibuk
        if (typeof pool.sibuk === 'number') return pool.sibuk > 0
        if (typeof pool.jalan === 'number' && pool.jalan > 0) return true
        if (typeof pool.aktif === 'number' && pool.aktif > 0) return true
    } catch { /* pool lagi rusak/berubah bentuk → anggap ga sibuk */ }
    return false
}

function ambilPool(opsi) {
    if (opsi && 'pool' in opsi) return opsi.pool ?? null
    return globalThis.__lainiwakuraMediaPool ?? null
}

async function matikanPool(pool) {
    try {
        if (pool) {
            if (typeof pool.matikanPool === 'function') return await pool.matikanPool('restart')
            if (typeof pool.matikan === 'function') return await pool.matikan()
        }
        // Kalau state global pool ga ada, pool-nya emang belum pernah dipakai →
        // JANGAN import modulnya: modul itu nge-spawn warm worker pas di-import,
        // jadi malah nambah proses pas kita mau mati. Kalau state ada, modulnya
        // udah ke-load (import cuma ambil cache) → aman.
        if (!pool) return
        const mod = await import('../function/media-worker-pool.js')
        if (typeof mod.matikanPool === 'function') return await mod.matikanPool('restart')
    } catch { /* pool belum ada / udah mati → abaikan */ }
}

/**
 * Env buat proses pengganti di jalur TANPA launcher (bot dijalanin langsung).
 * `MALLOC_TUNED` sengaja TIDAK diset: biar anak ngejalanin loop launcher di
 * index.js dan punya supervisor sendiri. Kalau diset, anak langsung jadi bot
 * tanpa launcher → restart berikutnya ga ada yang nge-spawn ulang (bot mati).
 */
export function envProsesBaru(env = process.env) {
    const envAnak = { ...env, ...MALLOC_ENV, __LAINIWAKURA_SUPERVISED: '1' }
    delete envAnak.__LAINIWAKURA_MALLOC_TUNED
    return envAnak
}

/** Jalur keluar default. `process.exit` beneran — cuma dipakai di runtime. */
async function keluarBawaan(info, env = process.env) {
    const rencana = putuskanKeluar({ supervised: env.__LAINIWAKURA_SUPERVISED })
    if (rencana.aksi === 'spawn-detached') {
        try {
            const { spawn } = await import('node:child_process')
            const anak = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
                detached: true,
                stdio: 'inherit',
                env: envProsesBaru(env)
            })
            anak.unref()
        } catch (err) {
            logWarn('⚠️ spawn proses baru gagal:', err.message)
        }
    }
    console.log(`♻️ Keluar dengan code ${rencana.kode} (${info?.alasan ?? '-'}) — proses baru ambil alih…`)
    process.exit(rencana.kode)
}

/**
 * Bikin instance manajer. Semua dependensi bisa di-inject → dipakai test.
 * Produksi pakai singleton `manajerRestart()` / `mulaiManajerRestart()`.
 */
export function buatManajerRestart(opsi = {}) {
    const env = opsi.env ?? process.env
    const kebijakan = { ...KEBIJAKAN_DEFAULT, ...(opsi.kebijakan ?? bacaKebijakan(env)) }
    const sekarang = opsi.sekarang ?? (() => Date.now())
    const tunggu = opsi.tunggu ?? ((ms) => new Promise(r => setTimeout(r, ms)))
    const tungguMs = Number.isFinite(opsi.tungguMs) ? opsi.tungguMs : 1500
    const bacaRss = opsi.bacaRss ?? (() => keMB(process.memoryUsage().rss))

    const state = {
        client: opsi.client ?? null,
        mulaiPada: sekarang(),
        aktivitasTerakhir: sekarang(),
        rssTerakhirCek: 0,
        rssMB: 0,
        pendingAlasan: null,
        pendingSejak: 0,
        sibuk: false,
        idleMs: 0,
        uptimeMs: 0,
        timer: null,
        jalan: false,
        restartJalan: false,
        alasanTerakhir: null,
        waktuRestartTerakhir: null,
        jumlahRestart: 0
    }

    const manajer = {
        kebijakan,
        state,

        pasangClient(client) {
            if (client) state.client = client
            return state.client
        },

        /** Dipanggil tiap pesan masuk (hook lib/handler.js) + tiap job media. */
        catatAktivitas() {
            state.aktivitasTerakhir = sekarang()
            return state.aktivitasTerakhir
        },

        sibukSekarang() {
            const pool = ambilPool(opsi)
            state.sibuk = poolSibuk(pool)
            return state.sibuk
        },

        /** Sampling kondisi sekarang (RSS cuma dibaca tiap RSS_CHECK_MS). */
        sampel() {
            const kini = sekarang()
            const perluCekRss = kebijakan.rssCheckMs <= 0 || state.rssTerakhirCek === 0 ||
                (kini - state.rssTerakhirCek) >= kebijakan.rssCheckMs
            if (perluCekRss) {
                state.rssTerakhirCek = kini
                try { state.rssMB = Math.max(0, Number(bacaRss()) || 0) } catch { /* gagal baca → pakai nilai lama */ }
            }
            const sibuk = poolSibuk(ambilPool(opsi))
            const idleMs = Math.max(0, kini - state.aktivitasTerakhir)
            state.sibuk = sibuk
            state.idleMs = idleMs
            state.uptimeMs = Math.max(0, kini - state.mulaiPada)
            return {
                idleMs,
                rssMB: state.rssMB,
                uptimeMs: state.uptimeMs,
                sibuk,
                pendingAlasan: state.pendingAlasan,
                pendingMs: state.pendingAlasan ? Math.max(0, kini - state.pendingSejak) : 0
            }
        },

        /** Satu putaran evaluasi. Async karena jalur restart-nya async. */
        async tik() {
            const putusan = putuskanRestart(manajer.sampel(), kebijakan)
            if (putusan.aksi === 'tandai') {
                if (!state.pendingAlasan) {
                    state.pendingAlasan = putusan.alasan
                    state.pendingSejak = sekarang()
                    console.log(`⏳ Restart ditandai (${putusan.alasan}) — nunggu idle dulu`)
                }
            } else if (putusan.aksi === 'restart') {
                state.pendingAlasan = null
                await manajer.jalankanRestart(putusan.alasan, {
                    segera: putusan.segera,
                    paksa: putusan.paksa
                })
            }
            return putusan
        },

        /** Jalur graceful: pool media → disconnect → tunggu flush → keluar. */
        async jalankanRestart(alasan, opsiJalan = {}) {
            if (state.restartJalan) return false
            state.restartJalan = true
            state.alasanTerakhir = alasan
            state.waktuRestartTerakhir = sekarang()
            state.jumlahRestart++
            console.log(`♻️ RESTART PROSES${opsiJalan.segera ? ' (segera)' : ''} — alasan: ${alasan}`)
            manajer.hentikan()

            const pool = opsiJalan.pool !== undefined ? opsiJalan.pool : ambilPool(opsi)
            await matikanPool(pool)
            try { await state.client?.disconnect?.() } catch (err) { logWarn('⚠️ disconnect gagal:', err.message) }
            await tunggu(tungguMs)

            const keluar = opsiJalan.keluar ?? opsi.keluar ?? ((info) => keluarBawaan(info, env))
            const info = {
                alasan,
                segera: !!opsiJalan.segera,
                paksa: !!opsiJalan.paksa,
                disupervisi: env.__LAINIWAKURA_SUPERVISED === '1'
            }
            try { return await keluar(info) } catch (err) {
                logWarn('⚠️ keluar gagal:', err.message)
                state.restartJalan = false
                manajer.mulai()   // proses masih idup → balikin pemantauan
                return false
            }
        },

        /**
         * Permintaan restart. `segera: true` → langsung; kalau tidak → ditandai
         * dan dieksekusi begitu idle (dipakai RSS lunak / jadwal).
         */
        async mintaRestart(alasan = 'manual', opsiMinta = {}) {
            const { segera = false, ...sisa } = opsiMinta
            if (state.restartJalan) return false
            if (segera) return manajer.jalankanRestart(alasan, { segera: true, ...sisa })
            if (!state.pendingAlasan) {
                state.pendingAlasan = alasan
                state.pendingSejak = sekarang()
            }
            console.log(`⏳ Restart diminta (${alasan}) — eksekusi pas idle`)
            return manajer.tik()
        },

        mulai() {
            if (state.jalan) return manajer
            state.jalan = true
            state.mulaiPada = sekarang()
            state.timer = setInterval(() => {
                manajer.tik().catch(err => logWarn('⚠️ cek restart gagal:', err.message))
            }, Math.max(1000, kebijakan.tickMs))
            state.timer.unref?.()
            console.log(
                `🩺 Manajer restart aktif — idle ${formatDurasi(kebijakan.idleRestartMs)}, ` +
                `RSS lunak ${kebijakan.rssLimitMB || 'off'}MB / keras ${kebijakan.rssHardLimitMB || 'off'}MB, ` +
                `jadwal ${formatDurasi(kebijakan.uptimeRestartMs)}`
            )
            return manajer
        },

        hentikan() {
            if (state.timer) { clearInterval(state.timer); state.timer = null }
            state.jalan = false
            return manajer
        },

        status() {
            return {
                aktif: state.jalan,
                uptimeMs: state.uptimeMs,
                idleMs: state.idleMs,
                rssMB: state.rssMB,
                sibuk: state.sibuk,
                pending: state.pendingAlasan,
                pendingMs: state.pendingAlasan ? Math.max(0, sekarang() - state.pendingSejak) : 0,
                alasanTerakhir: state.alasanTerakhir,
                waktuRestartTerakhir: state.waktuRestartTerakhir,
                jumlahRestart: state.jumlahRestart,
                restartJalan: state.restartJalan,
                kebijakan: { ...kebijakan }
            }
        }
    }

    return manajer
}

// ── Nota "RESTART SELESAI" ───────────────────────────────────────────────────
// Pola lama (globalThis.__RESTART_NOTICE) cuma idup di proses yang sama, jadi
// buat restart PROSES notasinya juga ditulis ke file — dibaca lagi pas boot
// berikutnya, terus dihapus (sekali pakai).

export function catatNotaRestart(from, opsi = {}) {
    if (!from) return null
    const key = opsi?.key ?? null
    globalThis.__RESTART_NOTICE = key ? { from, key } : from
    const file = opsi.file ?? FILE_NOTA_DEFAULT
    try {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, JSON.stringify({ from, ...(key ? { key } : {}), pada: Date.now() }))
    } catch (err) { logWarn('⚠️ gagal simpan nota restart:', err.message) }
    return from
}

export function ambilNotaRestart(opsi = {}) {
    const bentuk = (val) => {
        if (!val) return null
        if (typeof val === 'string') return opsi.withKey ? { from: val, key: null } : val
        const from = val?.from ?? null
        if (!from) return null
        return opsi.withKey ? { from, key: val?.key ?? null } : from
    }
    if (globalThis.__RESTART_NOTICE) {
        const raw = globalThis.__RESTART_NOTICE
        globalThis.__RESTART_NOTICE = null
        return bentuk(raw)
    }
    const file = opsi.file ?? FILE_NOTA_DEFAULT
    try {
        if (!existsSync(file)) return null
        const isi = JSON.parse(readFileSync(file, 'utf8'))
        rmSync(file, { force: true })
        // nota basi (mis. restart-nya gagal / bot sempat mati lama) → jangan kirim
        const maksUmurMs = opsi.maksUmurMs ?? 15 * 60 * 1000
        if (Date.now() - Number(isi?.pada ?? 0) > maksUmurMs) return null
        return bentuk(isi)
    } catch {
        try { rmSync(file, { force: true }) } catch {}
        return null
    }
}

// ── Singleton (state di globalThis biar ga dobel) ────────────────────────────

export function manajerRestart() {
    let m = globalThis.__lainiwakuraRestartManager
    if (!m) {
        m = buatManajerRestart()
        globalThis.__lainiwakuraRestartManager = m
    }
    return m
}

/** Dipanggil index.js setelah bot online. Idempotent. */
export function mulaiManajerRestart(client) {
    const m = manajerRestart()
    m.pasangClient(client)
    return m.mulai()
}

/** Hook tiap pesan masuk (lib/handler.js) — aman dipanggil walau manajer belum nyala. */
export function catatAktivitas() {
    return manajerRestart().catatAktivitas()
}

export async function mintaRestart(alasan, opsi) {
    return manajerRestart().mintaRestart(alasan, opsi)
}

export function statusRestart() {
    return manajerRestart().status()
}

export function hentikanManajerRestart() {
    return manajerRestart().hentikan()
}
