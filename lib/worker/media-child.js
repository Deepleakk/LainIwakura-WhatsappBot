/**
 * media-child.js — entry CHILD PROCESS buat kerjaan berat (sharp/canvas/...).
 *
 * Protokol pesan (parent → child): { id, op, payload }
 * Balasan (child → parent):
 *   sukses : { id, ok: true,  hasil }
 *   gagal  : { id, ok: false, error: { message, stack } }
 * Kontrol   : { op: '_berhenti' } → child keluar bersih (exit 0)
 *
 * Kenapa proses, bukan thread (lihat agent-helper/media-worker-notes.md):
 * worker thread tidak melepas native lib (libvips/Skia tetap ke-map di proses),
 * jadi RSS main naik ~37 → ~116 MB dan ga balik. Child process punya address
 * space sendiri: main tetap ~37 MB, dan begitu anak mati (~50-70 MB) lepas total.
 * Bonus: segfault Skia cuma ngebunuh anak, bukan bot.
 *
 * Yang SENGAJA ga ada di sini: import sharp / @napi-rs/canvas. Modul berat
 * di-import lazy di dalam handler job (lib/worker/jobs/index.js) supaya child
 * bisa siap cepat dan cuma nahan lib yang beneran dipakai. Error satu job
 * dibalas sebagai pesan — child TIDAK mati karenanya.
 */
import { JOBS } from './jobs/index.js'

const asal = (err) => (err && err.stack ? err.stack : String(err))
const balas = (pesan) => {
    try { process.send?.(pesan) } catch { /* parent udah pergi */ }
}

process.on('message', async (pesan) => {
    if (pesan?.op === '_berhenti') process.exit(0)
    const id = pesan?.id
    const op = pesan?.op
    try {
        const job = JOBS[op]
        if (typeof job !== 'function') throw new Error(`job tidak dikenal: ${JSON.stringify(op)}`)
        const hasil = await job(pesan?.payload, { op, id, pid: process.pid })
        balas({ id, ok: true, hasil })
    } catch (err) {
        balas({ id, ok: false, error: { message: err?.message || String(err), stack: asal(err) } })
    }
})

// Penting: kalau parent mati / terminate tanpa pemberitahuan, IPC-nya putus.
// Tanpa ini anak jadi orphan yang nahan ~50-70 MB sampai di-kill manual.
process.on('disconnect', () => process.exit(0))
