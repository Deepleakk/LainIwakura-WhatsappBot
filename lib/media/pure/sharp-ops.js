/**
 * pure/sharp-ops.js — operasi sharp MURNI (buffer masuk → buffer/objek keluar).
 *
 * SEMUA `import('sharp')` LAZY DI DALAM FUNGSI, tidak ada satu pun di top-level:
 * libvips ~18 MB native itu nempel di proses sampai prosesnya mati, jadi modul
 * ini sengaja bisa dibaca main thread tanpa ikut memuatnya. Yang manggil:
 *   - `lib/worker/jobs/sharp.js`   (di dalam child process pool → di sanalah
 *     libvips boleh nempel, karena anaknya bisa dimatikan kapan saja)
 *   - `lib/media/sharp-pool.js`    (jalur darurat MEDIA_INPROCESS=1 buat debug)
 *
 * Operasi di sini adalah hasil inventaris 6 file yang dulu nge-import sharp
 * statis (reply.js, imagepoll.js, image.js, otakudesusearch.js, otakudesusearch.js,
 * bachar.js). Signature tiap fungsi cuma objek payload — biar bisa lewat IPC
 * (child process) apa adanya.
 *
 * ATURAN: jangan tambah import berat di top-level file ini. Kalau butuh lib
 * native lain, import lazy dengan pola `muatSharp()` di bawah.
 */

/** cache import — dipanggil berkali-kali cuma bayar sekali per proses */
let sharpSiap = null

/**
 * Import sharp sekali per proses (hasilnya di-cache).
 * `cache(false)`: libvips nahan buffer hasil resize di cache internalnya; di
 * child satu job langsung dibalas lalu anaknya nganggur, jadi cache ga ada
 * gunanya dan cuma nambah RSS. `concurrency(1)`: satu job satu thread libvips —
 * cukup, dan ngurangin memori arena.
 */
function muatSharp() {
    if (!sharpSiap) {
        sharpSiap = import('sharp')
            .then(({ default: sharp }) => {
                try { sharp.cache(false) } catch { /* versi lama */ }
                try { sharp.concurrency(1) } catch { /* noop */ }
                return sharp
            })
            .catch((err) => { sharpSiap = null; throw err }) // gagal → bisa dicoba lagi
    }
    return sharpSiap
}

/** terima Buffer/Uint8Array/ArrayBuffer (payload IPC) → Buffer buat sharp */
export function keBuffer(nilai) {
    if (Buffer.isBuffer(nilai)) return nilai
    if (nilai instanceof Uint8Array) return Buffer.from(nilai.buffer, nilai.byteOffset, nilai.byteLength)
    if (nilai instanceof ArrayBuffer) return Buffer.from(nilai)
    throw new TypeError('payload.buffer harus Buffer/Uint8Array/ArrayBuffer')
}

/** angka aman buat resize: wajib > 0, dibulatkan */
function sisi(nilai, nama) {
    const n = Math.round(Number(nilai))
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${nama} harus angka > 0`)
    return n
}

/**
 * Resize "cover" lalu encode JPEG — dipakai thumbnail AdReply (reply.js, tiap
 * kirim banner) dan poster carousel (otakudesusearch).
 *
 * @param {{buffer: Buffer|Uint8Array, width: number, height: number, quality?: number,
 *          fit?: string, position?: string, withoutEnlargement?: boolean}} payload
 * @returns {Promise<Buffer>} JPEG
 */
export async function thumbCover({
    buffer, width, height, quality = 80, fit = 'cover', position, withoutEnlargement = false,
} = {}) {
    const sharp = await muatSharp()
    const opsi = { fit }
    if (position) opsi.position = position
    if (withoutEnlargement) opsi.withoutEnlargement = true
    return sharp(keBuffer(buffer))
        .resize(sisi(width, 'width'), sisi(height, 'height'), opsi)
        .jpeg({ quality: Number(quality) })
        .toBuffer()
}

/**
 * Normalisasi gambar jadi JPEG "aman WhatsApp": auto-orient EXIF, opsional
 * flatten transparansi ke putih, diperkecil ke dalam kotak maxWidth×maxHeight
 * (tanpa memperbesar).
 *
 * Return-nya sekalian dimensi hasil, persis `toBuffer({ resolveWithObject: true })`,
 * biar pemanggil (image.js / imagepoll.js) ga perlu round-trip `metadata()` lagi.
 *
 * @param {{buffer: Buffer|Uint8Array, maxWidth?: number, maxHeight?: number,
 *          quality?: number, flatten?: boolean, background?: string, rotate?: boolean}} payload
 * @returns {Promise<{buffer: Buffer, width: number, height: number}>}
 */
export async function jpegNormalize({
    buffer, maxWidth = 1024, maxHeight = 1024, quality = 85,
    flatten = true, background = '#ffffff', rotate = true,
} = {}) {
    const sharp = await muatSharp()
    let img = sharp(keBuffer(buffer))
    if (rotate) img = img.rotate()
    if (flatten) img = img.flatten({ background })
    const { data, info } = await img
        .resize(sisi(maxWidth, 'maxWidth'), sisi(maxHeight, 'maxHeight'), {
            fit: 'inside',
            withoutEnlargement: true,
        })
        .jpeg({ quality: Number(quality) })
        .toBuffer({ resolveWithObject: true })
    return { buffer: data, width: info.width, height: info.height }
}

/**
 * Encode ulang gambar jadi JPEG PROGRESSIVE (multi-scan) — syarat WhatsApp
 * supaya foto punya preview buram sebelum diunduh + bisa dihitung
 * `scanLengths/scansSidecar`. Auto-orient EXIF + flatten transparansi ke putih.
 *
 * @param {{buffer: Buffer|Uint8Array, quality?: number, background?: string,
 *          width?: number}} payload
 * @returns {Promise<{buffer: Buffer, width: number, height: number}>}
 */
export async function jpegProgressive({
    buffer, quality = 88, background = '#ffffff', width,
} = {}) {
    const sharp = await muatSharp()
    let img = sharp(keBuffer(buffer))
        .rotate()
        .flatten({ background })
    if (width) {
        img = img.resize({ width: sisi(width, 'width'), withoutEnlargement: true })
    }
    const { data, info } = await img
        .jpeg({ quality: Number(quality), progressive: true, chromaSubsampling: '4:2:0' })
        .toBuffer({ resolveWithObject: true })
    return { buffer: data, width: info.width, height: info.height }
}

/**
 * Thumbnail JPEG kecil (cover crop) buat `jpegThumbnail` di proto imageMessage.
 *
 * @param {{buffer: Buffer|Uint8Array, width?: number, height?: number, quality?: number,
 *          background?: string}} payload
 * @returns {Promise<Buffer>} JPEG
 */
export async function jpegThumb({
    buffer, width = 300, height = 200, quality = 75, background = '#ffffff',
} = {}) {
    const sharp = await muatSharp()
    return sharp(keBuffer(buffer))
        .rotate()
        .flatten({ background })
        .resize(sisi(width, 'width'), sisi(height, 'height'), { fit: 'cover' })
        .jpeg({ quality: Number(quality) })
        .toBuffer()
}

/**
 * Baca metadata gambar tanpa memuat libvips di pemanggil (dipakai tes &
 * diagnosa; imagepoll dapat dimensi langsung dari `jpegNormalize`).
 *
 * @param {{buffer: Buffer|Uint8Array}} payload
 * @returns {Promise<{width: number|null, height: number|null, format: string|null,
 *                    size: number|null, hasAlpha: boolean, pages: number}>}
 */
export async function metadata({ buffer } = {}) {
    const sharp = await muatSharp()
    const m = await sharp(keBuffer(buffer)).metadata()
    return {
        width: m.width ?? null,
        height: m.height ?? null,
        format: m.format ?? null,
        size: m.size ?? null,
        hasAlpha: !!m.hasAlpha,
        pages: m.pages ?? 1,
    }
}

/**
 * Resize lalu encode WebP — dipakai bachar.js buat avatar (cover 1:1) dan
 * gambar weapon (inside, tanpa memperbesar), hasilnya dijadikan data URI oleh
 * pemanggil.
 *
 * @param {{buffer: Buffer|Uint8Array, width: number, height?: number, fit?: string,
 *          quality?: number, withoutEnlargement?: boolean}} payload
 * @returns {Promise<Buffer>} WebP
 */
export async function webpResize({
    buffer, width, height = width, fit = 'cover', quality = 80, withoutEnlargement,
} = {}) {
    const sharp = await muatSharp()
    const tanpaPerbesar = withoutEnlargement === undefined ? fit === 'inside' : !!withoutEnlargement
    const opsi = { fit }
    if (tanpaPerbesar) opsi.withoutEnlargement = true
    return sharp(keBuffer(buffer))
        .resize(sisi(width, 'width'), sisi(height, 'height'), opsi)
        .webp({ quality: Number(quality) })
        .toBuffer()
}

/**
 * Sticker → WebP ({ animated: true }). Dipakai `;;s` saat sumbernya sticker:
 * sharp WAJIB `animated: true` biar semua frame webp ikut, kalau tidak animasi
 * jadi cuma frame pertama. Fit 'cover' = gaya crop, 'contain' = gaya full
 * (sisa ruang transparan).
 *
 * @param {{buffer: Buffer|Uint8Array, size?: number, fit?: string, quality?: number}} payload
 * @returns {Promise<Buffer>} WebP (boleh berisi banyak frame)
 */
export async function webpSticker({ buffer, size = 512, fit = 'cover', quality = 80 } = {}) {
    const sharp = await muatSharp()
    const sisiSticker = Math.max(16, Math.min(512, Number(size) || 512))
    return sharp(keBuffer(buffer), { animated: true })
        .resize(sisiSticker, sisiSticker, { fit })
        .webp({ quality: Number(quality) })
        .toBuffer()
}

/**
 * Resize cover + blur + WebP — background hero bachar.js (memorial lobby).
 *
 * @param {{buffer: Buffer|Uint8Array, width: number, height: number, blur?: number,
 *          quality?: number, fit?: string}} payload
 * @returns {Promise<Buffer>} WebP
 */
export async function webpBlur({
    buffer, width, height, blur = 3, quality = 55, fit = 'cover',
} = {}) {
    const sharp = await muatSharp()
    const nilaiBlur = Number(blur)
    return sharp(keBuffer(buffer))
        .resize(sisi(width, 'width'), sisi(height, 'height'), { fit })
        .blur(Number.isFinite(nilaiBlur) && nilaiBlur > 0 ? nilaiBlur : 0.3)
        .webp({ quality: Number(quality) })
        .toBuffer()
}
