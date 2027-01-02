/**
 * jobs/sharp.js — operasi sharp (libvips) buat child process pool.
 *
 * Satu op per operasi yang dibutuhkan hasil inventaris 6 file yang dulu
 * nge-import sharp di main thread. Logika murninya ada di
 * `lib/media/pure/sharp-ops.js` (single source of truth) — import modul itu
 * AMAN di top-level karena dia sendiri lazy-import sharp. Yang mahal (libvips
 * ~18 MB) baru ke-load saat fungsi ops dipanggil, di dalam proses ANAK ini.
 *
 * Job lama `sharp.png` & `sharp.webp` di `jobs/media.js` TETAP ada (jangan
 * dihapus — dipakai tes & jalur lain); file ini cuma nambah domain baru dan
 * di-pickup otomatis oleh `jobs/index.js`.
 *
 * op:
 *   sharp.thumbCover     { buffer, width, height, quality?, fit?, position?, withoutEnlargement? } → Buffer JPEG
 *   sharp.jpegNormalize  { buffer, maxWidth?, maxHeight?, quality?, flatten?, background?, rotate? } → { buffer, width, height }
 *   sharp.jpegProgressive { buffer, quality?, background?, width? }                              → { buffer, width, height } (JPEG progressive multi-scan)
 *   sharp.jpegThumb      { buffer, width?, height?, quality?, background? }                      → Buffer JPEG
 *   sharp.metadata       { buffer }                                                             → { width, height, format, size, hasAlpha, pages }
 *   sharp.webpResize     { buffer, width, height?, fit?, quality?, withoutEnlargement? }        → Buffer WebP
 *   sharp.webpBlur       { buffer, width, height, blur?, quality?, fit? }                       → Buffer WebP
 *   sharp.webpSticker    { buffer, size?, fit?, quality? }  (animated:true)                     → Buffer WebP
 */
import {
    thumbCover,
    jpegNormalize,
    jpegProgressive,
    jpegThumb,
    metadata,
    webpResize,
    webpBlur,
    webpSticker,
} from '../../media/pure/sharp-ops.js'

export const JOBS_SHARP = {
    /** thumbnail cover-crop → JPEG (AdReply reply.js, poster carousel) */
    'sharp.thumbCover'(payload = {}) {
        return thumbCover(payload)
    },

    /** normalisasi JPEG (rotate + flatten + inside resize) → { buffer, width, height } */
    'sharp.jpegNormalize'(payload = {}) {
        return jpegNormalize(payload)
    },

    /** encode JPEG progressive (buat preview buram + scansSidecar) → { buffer, width, height } */
    'sharp.jpegProgressive'(payload = {}) {
        return jpegProgressive(payload)
    },

    /** thumbnail JPEG kecil cover-crop → Buffer (jpegThumbnail proto) */
    'sharp.jpegThumb'(payload = {}) {
        return jpegThumb(payload)
    },

    /** metadata gambar → { width, height, format, size, hasAlpha, pages } */
    'sharp.metadata'(payload = {}) {
        return metadata(payload)
    },

    /** resize + WebP (bachar avatar/weapon) → Buffer WebP */
    'sharp.webpResize'(payload = {}) {
        return webpResize(payload)
    },

    /** resize sticker (animated:true) → Buffer WebP multi-frame (`;;s` reply sticker) */
    'sharp.webpSticker'(payload = {}) {
        return webpSticker(payload)
    },

    /** resize cover + blur + WebP (bachar background) → Buffer WebP */
    'sharp.webpBlur'(payload = {}) {
        return webpBlur(payload)
    },
}

export default JOBS_SHARP
