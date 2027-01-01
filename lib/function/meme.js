/**
 * meme.js — WRAPPER TIPIS ke pool child process (`lib/function/media-worker-pool.js`).
 *
 * Render-nya sekarang jalan di PROSES ANAK (op `meme.png` / `meme.animasi`,
 * logika di `lib/media/pure/meme.js`), jadi Skia/libvips ga pernah ke-load di
 * main thread dan puluhan MB native-nya ga nempel di RSS bot.
 * Baca `agent-helper/media-worker-notes.md`.
 *
 * Tanda tangan fungsi publik TETAP (dipakai command + tes):
 *   buatMeme({ imageBuffer, topText, bottomText })                 → Promise<Buffer PNG>
 *   buatMemeAnimasi({ imageBuffer, topText, bottomText, ...opts }) → Promise<{buffer, frame, w, h}>
 *   FONT_MEME, FONT_EMOJI, barisEmojiDoang, hitungKataReel,
 *   batasiKata, susunTeks, deteksiMediaGerak, mesinUntuk, mesinMeme  (re-export dari pure)
 *
 * Pintu darurat DEBUG: `MEDIA_INPROCESS=1` (atau `OC_MEDIA_INPROCESS=1` biar
 * seragam sama media-jalan) → render langsung di proses ini. Render in-process
 * juga otomatis dipakai kalau proses ini MEMANG proses render sekali-pakai
 * (`media-anak.mjs` / `media-child.js`) — lihat renderDiSini().
 * Kalau pool error, error-nya DILEMPAR APA ADANYA — tidak ada fallback diam-diam
 * ke in-process (fallback kayak gitu balikin masalah memori yang mau dibuang).
 */
export {
    FONT_MEME,
    FONT_EMOJI,
    barisEmojiDoang,
    hitungKataReel,
    batasiKata,
    susunTeks,
    deteksiMediaGerak,
    mesinUntuk,
    mesinMeme,
} from '../media/pure/meme.js'

const TIMEOUT_MEME = 60_000
const TIMEOUT_ANIMASI = 240_000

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
 * Render meme dari buffer gambar (PNG/JPEG/WebP).
 * @param {{imageBuffer: Buffer, topText?: string, bottomText?: string}} opsi
 * @returns {Promise<Buffer>} PNG hasil
 */
export async function buatMeme({ imageBuffer, topText = '', bottomText = '' } = {}) {
    if (renderDiSini()) {
        const { buatMeme: render } = await import('../media/pure/meme.js')
        const out = await render({ imageBuffer, topText, bottomText })
        void import('./memori.js').then((m) => m.trimMemori()).catch(() => {})
        return out
    }
    return lewatPool('meme.png', { imageBuffer, topText, bottomText }, TIMEOUT_MEME)
}

/**
 * Render meme untuk media BERGERAK (sticker animasi webp / GIF / video):
 * teks yang sama ditempel ke tiap frame, hasilnya webp animasi.
 * @returns {Promise<{buffer: Buffer, frame: number, w: number, h: number}>}
 */
export async function buatMemeAnimasi({
    imageBuffer, topText = '', bottomText = '', fps = 12, maxDetik = 4, maxSisi = 512,
    quality = 78, maksBytes = 900 * 1024
} = {}) {
    if (renderDiSini()) {
        const { buatMemeAnimasi: render } = await import('../media/pure/meme.js')
        const out = await render({ imageBuffer, topText, bottomText, fps, maxDetik, maxSisi, quality, maksBytes })
        void import('./memori.js').then((m) => m.trimMemori()).catch(() => {})
        return out
    }
    return lewatPool('meme.animasi', {
        imageBuffer, topText, bottomText, fps, maxDetik, maxSisi, quality, maksBytes,
    }, TIMEOUT_ANIMASI)
}