/**
 * sharp-pool.js — jembatan tipis dari main thread ke POOL child process buat
 * semua operasi sharp (libvips).
 *
 * Kenapa ada file ini: `sharp` dulu di-import STATIS di 6 file yang dimuat
 * main thread (reply.js, imagepoll.js, function/image.js, otakudesusearch.js,
 * otakudesusearch.js, bachar.js). Selama salah satunya ke-load, libvips ~18 MB
 * nempel permanen di RSS bot dan ga bisa dilepas (dlopen native addon itu
 * process-wide). Sekarang keenam file itu cuma manggil `jalankanSharp(op, ...)`;
 * libvips hidup di proses anak yang bisa dimatikan kapan saja.
 *
 * `jalankanMedia` dari `lib/function/media-worker-pool.js` di-import LAZY:
 * modul pool itu (saat di-import) langsung spawn anak warm, jadi jangan
 * di-import di top-level file yang ke-load saat boot.
 *
 * Pintu darurat DEBUG: `MEDIA_INPROCESS=1` (atau `OC_MEDIA_INPROCESS=1`) →
 * operasi jalan langsung di proses ini. Konsekuensinya libvips bakal ke-load
 * DAN NEMPEL di main thread (persis masalah yang mau dibuang) — cuma buat
 * debug, jangan dijadikan default. Jalur in-process juga otomatis dipakai kalau
 * proses ini MEMANG proses render sekali-pakai (`media-anak.mjs` /
 * `media-child.js`), supaya anak yang lahir dari `media-jalan` ga spawn pool
 * lagi (proses kayak gitu ga keluar walau kerjanya udah kelar — lihat catatan
 * di lib/function/brat.js).
 *
 * Kalau pool error, ERRORNya DILEMPAR APA ADANYA. Tidak ada fallback diam-diam
 * ke in-process: fallback kayak gitu nyembunyiin masalah sambil balikin libvips
 * ke main thread.
 */

/** timeout default job sharp (ms). Semua op di sini kerja di buffer, ga ada I/O jaringan. */
export const TIMEOUT_SHARP = 60_000

function renderDiSini() {
    if (process.env.MEDIA_INPROCESS === '1' || process.env.OC_MEDIA_INPROCESS === '1') return true
    return /(?:^|[\\/])(media-anak\.mjs|media-child\.js)$/.test(process.argv[1] ?? '')
}

/**
 * Jalanin satu op sharp hasil migrasi (`sharp.thumbCover`, `sharp.jpegNormalize`,
 * `sharp.jpegThumb`, `sharp.metadata`, `sharp.webpResize`, `sharp.webpBlur`).
 *
 * @param {string} op nama op di `lib/worker/jobs/sharp.js` (JOBS_SHARP)
 * @param {object} payload buffer + opsi op, harus serializable IPC
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<Buffer|{buffer: Buffer, width: number, height: number}|object>}
 */
export async function jalankanSharp(op, payload = {}, { timeoutMs = TIMEOUT_SHARP } = {}) {
    if (typeof op !== 'string' || !op) throw new Error('op sharp harus string')
    if (renderDiSini()) {
        // hanya di proses yang memang siap mati / debug: boleh load libvips di sini
        const { JOBS_SHARP } = await import('../worker/jobs/sharp.js')
        const job = JOBS_SHARP[op]
        if (typeof job !== 'function') throw new Error(`op sharp tidak dikenal: ${op}`)
        const keluaran = await job(payload)
        void import('../function/memori.js').then((m) => m.trimMemori()).catch(() => {})
        return keluaran
    }
    const { jalankanMedia } = await import('../function/media-worker-pool.js')
    return jalankanMedia(op, payload, { timeoutMs })
}
