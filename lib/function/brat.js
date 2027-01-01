/**
 * brat.js — WRAPPER TIPIS ke pool child process (`lib/function/media-worker-pool.js`).
 *
 * Render-nya sekarang jalan di PROSES ANAK (op `brat.png` / `brat.vid`, logika
 * di `lib/media/pure/brat.js`), jadi Skia ga pernah ke-load di main thread dan
 * ~50 MB native-nya ga nempel di RSS bot. Baca `agent-helper/media-worker-notes.md`.
 *
 * Tanda tangan fungsi publik TETAP (dipakai banyak command):
 *   bratGen(teks)            → Promise<Buffer PNG>
 *   bratVid(teks, opts)      → Promise<Buffer MP4>
 *
 * Pintu darurat DEBUG: `MEDIA_INPROCESS=1` (atau `OC_MEDIA_INPROCESS=1` biar
 * seragam sama media-jalan) → render langsung di proses ini. Render in-process
 * juga otomatis dipakai kalau proses ini MEMANG proses render sekali-pakai
 * (`media-anak.mjs` / `media-child.js`) — lihat renderDiSini(). Itu cuma buat
 * ngecek renderer; JANGAN dijadikan default — render in-process balikin masalah
 * memori aslinya (Skia nempel permanen).
 *
 * Kalau pool error, ERRORNya DILEMPAR APA ADANYA. Tidak ada fallback diam-diam
 * ke in-process: kalau pool rusak, masalahnya harus kelihatan, bukan disembunyiin
 * sambil balik ke render di main thread.
 */
export const UKURAN_BRAT = 500

/** timeout job (ms). vid mahal: ffmpeg + per-frame render. */
const TIMEOUT_PNG = 60_000
const TIMEOUT_VID = 240_000

/**
 * Render DI PROSES INI (bukan spawn proses baru) kalau:
 *  - `MEDIA_INPROCESS=1` / `OC_MEDIA_INPROCESS=1` → debug, dipaksa user;
 *  - proses ini SUDAH proses render sekali-pakai: `media-anak.mjs` (dipanggil
 *    `lib/function/media-jalan.js`) atau `media-child.js` (anak pool ini sendiri).
 *
 * Kenapa yang kedua wajib: kalau kita spawn anak lagi dari `media-anak.mjs`,
 * proses itu GA KELUAR walau kerjanya udah kelar — pipe stdout/stderr + channel
 * IPC anak nahan event loop dan `unref()` ga nutupin itu (kejadian nyata:
 * `media-jalan` timeout 180 dtk, render gagal walau hasilnya udah jadi).
 * Selain itu percuma: proses itu sendiri udah proses buangan yang siap mati.
 */
function renderDiSini() {
    if (process.env.MEDIA_INPROCESS === '1' || process.env.OC_MEDIA_INPROCESS === '1') return true
    return /(?:^|[\\/])(media-anak\.mjs|media-child\.js)$/.test(process.argv[1] ?? '')
}

function lewatPool(op, payload, timeoutMs) {
    return import('./media-worker-pool.js').then(({ jalankanMedia }) => jalankanMedia(op, payload, { timeoutMs }))
}

/**
 * Render teks brat jadi PNG (500×500).
 * @param {string} teks
 * @returns {Promise<Buffer>} PNG
 */
export async function bratGen(teks) {
    const teksBersih = String(teks ?? '')
    if (renderDiSini()) {
        const { bratGen: render } = await import('../media/pure/brat.js')
        const out = await render(teksBersih)
        void import('./memori.js').then((m) => m.trimMemori()).catch(() => {})
        return out
    }
    return lewatPool('brat.png', { teks: teksBersih }, TIMEOUT_PNG)
}

/**
 * Render brat "diketik" jadi video MP4 (H.264).
 * @param {string} teks
 * @param {{jedaPerKata?:number, fps?:number}} opts
 * @returns {Promise<Buffer>} MP4
 */
export async function bratVid(teks, { jedaPerKata = 2, fps = 25 } = {}) {
    const teksBersih = String(teks ?? '')
    if (renderDiSini()) {
        const { bratVid: render } = await import('../media/pure/brat.js')
        const out = await render(teksBersih, { jedaPerKata, fps })
        void import('./memori.js').then((m) => m.trimMemori()).catch(() => {})
        return out
    }
    return lewatPool('brat.vid', { teks: teksBersih, jedaPerKata, fps }, TIMEOUT_VID)
}