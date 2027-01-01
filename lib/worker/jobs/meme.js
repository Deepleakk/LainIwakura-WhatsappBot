/**
 * jobs/meme.js — job renderer meme buat child process pool.
 *
 * Logika render-nya ada di `lib/media/pure/meme.js` (single source of truth);
 * file ini cuma jembatan nama op → fungsi. Import pure module aman di top-level
 * karena modul itu sendiri ga nge-load Skia/libvips/ffmpeg sampai fungsinya dipanggil.
 *
 * op:
 *   meme.png      payload { imageBuffer, topText?, bottomText? }        → Buffer PNG
 *   meme.animasi  payload { imageBuffer, topText?, bottomText?, fps?, maxDetik?,
 *                           maxSisi?, quality?, maksBytes? }
 *                 → { buffer, frame, w, h } (webp animasi)
 */
import { buatMeme, buatMemeAnimasi } from '../../media/pure/meme.js'

export const JOBS_MEME = {
    /** meme.png — gambar + teks → PNG (dimensi sama kayak input, maks 1080) */
    async 'meme.png'(payload = {}) {
        return buatMeme({
            imageBuffer: payload.imageBuffer,
            topText: payload.topText ?? '',
            bottomText: payload.bottomText ?? '',
        })
    },

    /** meme.animasi — media bergerak + teks → webp animasi siap jadi stiker */
    async 'meme.animasi'(payload = {}) {
        return buatMemeAnimasi({
            imageBuffer: payload.imageBuffer,
            topText: payload.topText ?? '',
            bottomText: payload.bottomText ?? '',
            ...(payload.fps ? { fps: payload.fps } : {}),
            ...(payload.maxDetik ? { maxDetik: payload.maxDetik } : {}),
            ...(payload.maxSisi ? { maxSisi: payload.maxSisi } : {}),
            ...(payload.quality ? { quality: payload.quality } : {}),
            ...(payload.maksBytes ? { maksBytes: payload.maksBytes } : {}),
        })
    },
}

export default JOBS_MEME