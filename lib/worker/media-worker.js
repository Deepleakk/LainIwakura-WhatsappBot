/**
 * media-worker.js — entry Worker thread (VERSI LAMA).
 *
 * DIGANTIKAN oleh media-child.js — Worker thread tidak melepas native lib
 * (libvips/Skia tetap ke-map di proses), lihat agent-helper/media-worker-notes.md.
 * Jangan di-import lagi; file ini disimpan cuma sebagai catatan sejarah.
 *
 * Protokol pesan (parent → worker): { id, op, payload }
 * Balasan (worker → parent):
 *   sukses : { id, ok: true,  hasil }
 *   gagal  : { id, ok: false, error: { message, stack } }
 *
 * Yang SENGAJA ga ada di sini: import sharp / @napi-rs/canvas. Semua modul
 * berat di-import lazy di dalam handler job (lib/worker/jobs/index.js), jadi
 * thread ini start cepat dan cuma nahan lib yang beneran dipakai. Error dari
 * handler ditangkep dan dibalas sebagai pesan — worker TIDAK mati gara-gara
 * satu job gagal (biar ga bayar ~5 dtk load ulang).
 */
import { parentPort, threadId } from 'node:worker_threads'
import { JOBS } from './jobs/index.js'

if (!parentPort) throw new Error('media-worker.js harus dijalankan sebagai Worker thread')

const asal = (err) => (err && err.stack ? err.stack : String(err))

parentPort.on('message', async (pesan) => {
    const id = pesan?.id
    const op = pesan?.op
    try {
        const job = JOBS[op]
        if (typeof job !== 'function') throw new Error(`job tidak dikenal: ${JSON.stringify(op)}`)
        const hasil = await job(pesan?.payload, { op, id, threadId })
        parentPort.postMessage({ id, ok: true, hasil })
    } catch (err) {
        parentPort.postMessage({
            id,
            ok: false,
            error: { message: err?.message || String(err), stack: asal(err) },
        })
    }
})

// parent mati / terminate() → thread ini ikut berhenti, ga perlu bersih-bersih
parentPort.on('close', () => process.exit(0))
