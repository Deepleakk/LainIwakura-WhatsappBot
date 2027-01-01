/**
 * jobs/index.js — registry job buat lib/worker/media-child.js (child process).
 * Job dipecah per domain file biar gelombang migrasi berikutnya tinggal nambah
 * file sendiri tanpa berebut satu file. Di sini cuma agregator — dan agregatornya
 * AUTO-DISCOVER: semua `jobs/*.js` (kecuali index.js) di-import otomatis, jadi
 * nambah domain BARU TIDAK PERLU ngedit file ini sama sekali.
 *
 *   jobs/media.js  → ping, tidur, _crash, sharp.png, sharp.webp, canvas.png
 *   jobs/brat.js   → brat.png, brat.vid
 *   jobs/meme.js   → meme.png, meme.animasi
 *
 * Konvensi domain file: export objek bernama `JOBS_<DOMAIN>` (mis. `JOBS_VIDEO`),
 * isinya `{ '<op>': async (payload, ctx) => hasil }`. Export lain diabaikan
 * kecuali namanya diawali "JOBS".
 *
 * Kontrak tiap job: `async (payload, ctx) => hasil`.
 *  - `payload` HARUS bisa di-serialize lewat IPC (Buffer/Uint8Array/string/number/objek biasa).
 *  - `hasil` juga HARUS bisa di-serialize (Buffer boleh; balik ke parent sebagai Uint8Array
 *    dan di-normalisasi jadi Buffer sama pool).
 *  - `ctx` = { op, id, pid } buat logging/diagnosa.
 *
 * ATURAN PENTING: modul berat (sharp, @napi-rs/canvas, resvg, ffmpeg, ...) JANGAN
 * di-import di top-level file job mana pun. Import-nya lazy di dalam handler
 * (atau di dalam `lib/media/pure/*`), biar:
 *  1) anak bisa start dalam hitungan ms (cuma baca file-file ini),
 *  2) anak yang cuma dipakai buat `ping` ga pernah bayar ~5 dtk load libvips/Skia,
 *  3) cuma lib yang beneran dipakai yang nempel di registry ESM anak.
 *
 * Jangan lempar error buat hal normal — error cuma buat kasus gagal; anak tetap
 * hidup walau handler throw.
 */
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'

const DIR = dirname(fileURLToPath(import.meta.url))

/** Nama file domain, urut biar urutan import deterministik. */
export const DOMAIN_FILES = readdirSync(DIR)
    .filter(f => f.endsWith('.js') && f !== 'index.js')
    .sort()

export const JOBS = {}
/** Domain yang gagal di-import (dilewati, tidak bikin anak mati). */
export const DOMAIN_GAGAL = []

for (const file of DOMAIN_FILES) {
    try {
        const mod = await import(new URL(`./${file}`, import.meta.url).href)
        for (const [nama, nilai] of Object.entries(mod)) {
            if (!nama.startsWith('JOBS')) continue
            if (!nilai || typeof nilai !== 'object' || Array.isArray(nilai)) continue
            Object.assign(JOBS, nilai)
        }
    } catch (err) {
        DOMAIN_GAGAL.push({ file, message: err?.message ?? String(err) })
        console.warn(`[media] job domain ${file} gagal di-import: ${err?.message ?? err}`)
    }
}

export default JOBS
