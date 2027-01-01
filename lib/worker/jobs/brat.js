/**
 * jobs/brat.js — job renderer "brat" buat child process pool.
 *
 * Logika render-nya ada di `lib/media/pure/brat.js` (single source of truth);
 * file ini cuma jembatan nama op → fungsi. Import pure module aman di top-level
 * karena modul itu sendiri ga nge-load Skia/ffmpeg sampai fungsinya dipanggil.
 *
 * op:
 *   brat.png  payload { teks }                          → Buffer PNG
 *   brat.vid  payload { teks, jedaPerKata?, fps? }      → Buffer MP4
 */
import { bratGen, bratVid } from '../../media/pure/brat.js'

export const JOBS_BRAT = {
    /** brat.png — teks → PNG 500×500 */
    async 'brat.png'(payload = {}) {
        return bratGen(payload.teks)
    },

    /** brat.vid — teks → MP4 (tiap kata muncul berurutan) */
    async 'brat.vid'(payload = {}) {
        return bratVid(payload.teks, { jedaPerKata: payload.jedaPerKata, fps: payload.fps })
    },
}

export default JOBS_BRAT
