/**
 * pure/meme.js — render meme buat `.smeme` (CANVAS ONLY, tanpa binary sistem).
 *
 * KUMPULAN RENDER MURNI: input buffer gambar + teks → output Buffer/kapabilitas.
 * **Tidak ada import berat di top-level** — `@napi-rs/canvas`, sharp, dan
 * ffmpeg-static di-import lazy DI DALAM fungsi. Jadi modul ini bisa dibaca main
 * thread (buat wrapper/info) tanpa nge-load Skia/libvips ke RSS bot. Yang manggil:
 * `lib/worker/jobs/meme.js` (di dalam child process pool) dan
 * `lib/function/meme.js` (wrapper + jalur darurat MEDIA_INPROCESS=1).
 *
 * Aturan render:
 *  • FONT = **Roboto** dari `assets/fonts/Roboto-Regular.ttf` (+ NotoColorEmoji
 *    biar emoji tetep warna). Ga butuh GraphicsMagick / meme-maker.
 *  • AUTO-FIT: ukuran font otomatis mengecil sampai semua baris (hasil
 *    word-wrap) muat di lebar & tinggi gambar — teks TIDAK BISA keluar foto.
 *  • Satu teks ATAU dua teks: tinggi blok teks MAKS 1/4 tinggi media
 *    (auto-fit, tetap center). Biar ga nutupin sticker/foto.
 *  • Teks dua sisi tetap di-wrap & auto-shrink biar ga saling tabrakan.
 *
 * Input teks boleh bawa newline literal "\n" (udah di-unescape di command).
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Font dari assets repo. `process.cwd()` dipertahankan (perilaku lama: bot
 * dijalanin dari root repo), fallback ke path relatif modul kalau cwd beda —
 * anak proses pool mewarisi cwd parent, jadi normalnya dua-duanya sama.
 */
const FONT_DIR = (() => {
    const dariCwd = join(process.cwd(), 'assets', 'fonts')
    if (existsSync(dariCwd)) return dariCwd
    const dariModul = join(dirname(fileURLToPath(import.meta.url)), '../../..', 'assets', 'fonts')
    return existsSync(dariModul) ? dariModul : dariCwd
})()
/** font utama — Impact (font meme klasik), disalin dari sdcard user.
 *  Roboto tetap dipakai sebagai cadangan kalau Impact tidak ada. */
export const FONT_MEME = join(FONT_DIR, 'Impact-Meme.ttf')
export const FONT_MEME_CADANGAN = join(FONT_DIR, 'Roboto-Regular.ttf')
/** varian Impact yang punya glyph unicode lebih lengkap (emoji/aksara non-latin) */
export const FONT_MEME_UNICODE = join(FONT_DIR, 'Impact-Meme-Unicode.ttf')
/** font emoji warna (opsional) */
export const FONT_EMOJI = join(FONT_DIR, 'NotoColorEmoji.ttf')
const FONT_STACK = 'ImpactMeme, ImpactMemeUnicode, RobotoMeme, MemeEmoji, sans-serif'

let _fontSiap = false
async function siapkanFont() {
    if (_fontSiap) return FONT_STACK
    const { GlobalFonts } = await import('@napi-rs/canvas')
    // Impact dulu (font meme), Roboto cuma cadangan
    try {
        if (existsSync(FONT_MEME)) GlobalFonts.registerFromPath(FONT_MEME, 'ImpactMeme')
        else if (existsSync(FONT_MEME_CADANGAN)) GlobalFonts.registerFromPath(FONT_MEME_CADANGAN, 'ImpactMeme')
    } catch { /* fallback sans */ }
    // varian unicode: dipakai mesin font untuk glyph yang tidak ada di Impact biasa
    try {
        if (existsSync(FONT_MEME_UNICODE)) GlobalFonts.registerFromPath(FONT_MEME_UNICODE, 'ImpactMemeUnicode')
    } catch { /* ga ada varian unicode */ }
    try {
        if (existsSync(FONT_MEME_CADANGAN)) GlobalFonts.registerFromPath(FONT_MEME_CADANGAN, 'RobotoMeme')
    } catch { /* fallback sans */ }
    try {
        if (existsSync(FONT_EMOJI)) GlobalFonts.registerFromPath(FONT_EMOJI, 'MemeEmoji')
    } catch { /* emoji ga kepasang → mono */ }
    _fontSiap = true
    return FONT_STACK
}

/** token emoji doang (ga dihitung sebagai kata) */
const RE_EMOJI_ONLY = /^[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D\s]+$/u

/**
 * Baris cuma berisi EMOJI (tanpa huruf/angka sama sekali)?
 *
 * KENAPA PENTING: NotoColorEmoji itu font BITMAP. Kalau satu baris isinya
 * emoji doang, canvas nggak punya glyph Latin buat jadi patokan baseline →
 * emoji ketarik NAIK ~40-56px dibanding teks biasa (`textBaseline='top'`).
 * Itu penyebab ".smeme emoji doang offset ke atas" (kalau ada teksnya, patokan
 * baseline ikut huruf normal → kelihatan bener).
 */
const RE_BARIS_EMOJI_DOANG = /^[^\p{L}\p{N}]*$|^[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D\s]+$/u
export function barisEmojiDoang(teks) {
    const t = String(teks ?? '').trim()
    if (!t) return false
    if (RE_KATA.test(t)) return false                       // ada huruf/angka → bukan emoji doang
    return RE_EMOJI_ONLY.test(t)                            // cuma emoji + spasi
}
/** ada huruf/angka = kata beneran */
const RE_KATA = /[\p{L}\p{N}]/u

/** hitung kata BENERAN (emoji & tanda baca doang ga dihitung) */
export function hitungKataReel(teks) {
    return String(teks ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .filter((t) => RE_KATA.test(t) && !RE_EMOJI_ONLY.test(t))
        .length
}

/**
 * Batasi teks jadi maksimal `maks` kata (emoji ga dihitung) — dipakai buat
 * kasus teks SATU sisi. Emoji di ujung teks tetep dibawa.
 */
export function batasiKata(teks, maks = 4) {
    const tokens = String(teks ?? '').split(/\s+/).filter(Boolean)
    const hasil = []
    let kata = 0
    let dipotong = false
    for (const t of tokens) {
        const emojiOnly = RE_EMOJI_ONLY.test(t) || !RE_KATA.test(t)
        if (emojiOnly) {
            if (!dipotong) hasil.push(t)   // emoji sebelum kata ke-5 tetep ikut
            continue
        }
        if (kata < maks) {
            hasil.push(t)
            kata++
        } else {
            dipotong = true
        }
    }
    return hasil.join(' ')
}

/** teks yang BENAR-BENAR digambar: emoji-doang dikasih ZWSP (patokan baseline) */
function ukuranGambar(teks) {
    return barisEmojiDoang(teks) ? `\u200B${teks}\u200B` : String(teks ?? '')
}

/** pecah teks jadi baris: "\n" eksplisit + word-wrap sesuai lebar kanvas */
function pecahBaris(ctx, teks, maxWidth) {
    const hasil = []
    for (const baris of String(teks ?? '').split('\n')) {
        const kata = baris.split(/\s+/).filter(Boolean)
        if (!kata.length) continue
        let kini = ''
        for (const k of kata) {
            const coba = kini ? `${kini} ${k}` : k
            if (ctx.measureText(coba).width > maxWidth && kini) {
                hasil.push(kini)
                kini = k
            } else {
                kini = coba
            }
        }
        if (kini) hasil.push(kini)
    }
    return hasil
}

/**
 * Susun teks dgn AUTO-FIT: coba ukuran `ukuranAwal`, kalau baris hasil wrap
 * masih lebar/tinggi (atau ada 1 kata yg lebih lebar dari kanvas) → kecilin
 * font 10% terus sampai muat. Jadi teks MUSTAHIL keluar gambar.
 */
export function susunTeks(ctx, teks, { maxWidth, maxHeight, ukuranAwal, ukuranMin = 12 }) {
    let uk = ukuranAwal
    let baris = []
    for (let i = 0; i < 40; i++) {
        ctx.font = `bold ${Math.round(uk)}px ${FONT_STACK}`
        baris = pecahBaris(ctx, teks, maxWidth)
        if (!baris.length) return { baris: [], ukuran: Math.round(uk) }
        const tinggiTotal = baris.length * uk * 1.12
        // ukur versi final (emoji-doang dapat ZWSP) biar lebar sama dgn yg digambar
        const terlebar = Math.max(...baris.map((b) => ctx.measureText(ukuranGambar(b)).width))
        if (tinggiTotal <= maxHeight && terlebar <= maxWidth) return { baris, ukuran: Math.round(uk) }
        if (uk <= ukuranMin) return { baris, ukuran: Math.round(ukuranMin) }
        uk = Math.max(ukuranMin, uk * 0.9)
    }
    return { baris, ukuran: Math.round(uk) }
}

/** gambar baris teks putih + outline hitam (center, ga boleh ngelewatin maxWidth) */
function gambarBaris(ctx, baris, ukuran, w, mulaiY, lineWidth, maxWidth) {
    ctx.font = `bold ${ukuran}px ${FONT_STACK}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.fillStyle = '#FFFFFF'
    ctx.strokeStyle = '#000000'
    ctx.lineWidth = lineWidth
    ctx.lineJoin = 'round'
    ctx.miterLimit = 2
    const batas = maxWidth ?? w
    baris.forEach((t, i) => {
        const y = mulaiY + i * (ukuran * 1.12)
        // Emoji doang: kasih ZERO WIDTH SPACE (U+200B) di kedua sisi supaya
        // baris punya patokan baseline dari font teks → emoji ga naik. Ukuran
        // glyphnya 0, jadi teksnya ga geser horizontal & ga nambah lebar.
        const gambar = ukuranGambar(t)
        ctx.strokeText(gambar, w / 2, y, batas)
        ctx.fillText(gambar, w / 2, y, batas)
    })
}

/**
 * Hitung layout teks buat ukuran kanvas tertentu (SEKALI per gambar).
 * Dipisah dari render biar meme ANIMASI bisa pakai layout yang sama di
 * semua frame (teks ga "meloncat" antar frame).
 */
function susunMeme(ctx, { w, h, topText = '', bottomText = '' }) {
    const adaAtas = String(topText ?? '').trim().length > 0
    const adaBawah = String(bottomText ?? '').trim().length > 0
    const satuSisi = (adaAtas ? 1 : 0) + (adaBawah ? 1 : 0) === 1

    // padding & batas kerja. Tinggi teks SELALU 1/4 media — satu teks yang
    // dulu di-GEDEin sampai nutupin sticker sekarang ikut batas yang sama.
    // Ukuran awal 15% sisi terpendek (dulu 10%) biar teks lebih kebaca;
    // batas tinggi 28,75% (1/4 + 15%) biar teks gede ga kejepit di ujung.
    const padding = Math.round(Math.min(w, h) * 0.04)
    const maxWidth = Math.max(16, w - padding * 2)
    const maxHeight = Math.max(16, Math.round(h * 0.2875))
    const ukuranAwal = Math.max(20, Math.round(Math.min(w, h) * 0.15))

    let susunAtas = null
    let susunBawah = null
    for (let percobaan = 0; percobaan < 6; percobaan++) {
        susunAtas = adaAtas ? susunTeks(ctx, topText, { maxWidth, maxHeight, ukuranAwal }) : null
        susunBawah = adaBawah ? susunTeks(ctx, bottomText, { maxWidth, maxHeight, ukuranAwal }) : null
        const tinggiAtas = susunAtas ? susunAtas.baris.length * susunAtas.ukuran * 1.12 : 0
        const tinggiBawah = susunBawah ? susunBawah.baris.length * susunBawah.ukuran * 1.12 : 0
        if (tinggiAtas + tinggiBawah <= h * 0.94) break
        susunAtas = susunAtas ? susunTeks(ctx, topText, { maxWidth, maxHeight: Math.round(maxHeight * 0.85), ukuranAwal: Math.round(susunAtas.ukuran * 0.9) }) : null
        susunBawah = susunBawah ? susunTeks(ctx, bottomText, { maxWidth, maxHeight: Math.round(maxHeight * 0.85), ukuranAwal: Math.round((susunBawah?.ukuran ?? ukuranAwal) * 0.9) }) : null
    }
    return { susunAtas, susunBawah, padding, maxWidth, satuSisi, adaAtas }
}

/** gambar teks meme sesuai layout ke ctx (dipanggil tiap frame) */
function gambarMeme(ctx, layout, { w, h }) {
    const { susunAtas, susunBawah, padding, maxWidth, satuSisi, adaAtas } = layout
    if (susunAtas?.baris.length) {
        const lw = Math.max(2, Math.round(susunAtas.ukuran * 0.09))
        gambarBaris(ctx, susunAtas.baris, susunAtas.ukuran, w, padding, lw, maxWidth)
    }
    if (susunBawah?.baris.length) {
        const lw = Math.max(2, Math.round(susunBawah.ukuran * 0.09))
        const tinggi = susunBawah.baris.length * susunBawah.ukuran * 1.12
        const mulaiY = Math.max(padding, h - padding - tinggi + susunBawah.ukuran * 0.12)
        gambarBaris(ctx, susunBawah.baris, susunBawah.ukuran, w, mulaiY, lw, maxWidth)
    }
}

/**
 * Render meme dari buffer gambar (PNG/JPEG/WebP — sticker juga bisa, asal
 * sudah dikonversi ke gambar statis).
 * @returns {Promise<Buffer>} PNG hasil
 */
export async function buatMeme({ imageBuffer, topText = '', bottomText = '' } = {}) {
    if (!imageBuffer?.length) throw new Error('gambar kosong')
    const { createCanvas, loadImage } = await import('@napi-rs/canvas')
    await siapkanFont()
    const img = await loadImage(imageBuffer)

    // batasi ukuran biar ga berat (jaga aspect ratio)
    const maks = 1080
    const skala = Math.min(1, maks / Math.max(img.width, img.height))
    const w = Math.max(1, Math.round(img.width * skala))
    const h = Math.max(1, Math.round(img.height * skala))
    const canvas = createCanvas(w, h)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, w, h)

    const layout = susunMeme(ctx, { w, h, topText, bottomText })
    gambarMeme(ctx, layout, { w, h })

    return canvas.toBuffer('image/png')
}

/**
 * Render meme untuk media BERGERAK (sticker animasi webp, GIF, atau video).
 * Semua frame dikasih teks yang sama, lalu di-encode jadi webp animasi
 * (siap dijadikan sticker).
 *
 * @returns {Promise<{ buffer: Buffer, frame: number, w: number, h: number }>}
 */
export async function buatMemeAnimasi({
    imageBuffer, topText = '', bottomText = '', fps = 12, maxDetik = 4, maxSisi = 512,
    quality = 78, maksBytes = 900 * 1024
} = {}) {
    if (!imageBuffer?.length) throw new Error('media kosong')
    const { createCanvas, loadImage } = await import('@napi-rs/canvas')
    await siapkanFont()

    const { mkdtemp, readFile, readdir, rm, writeFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const execFileAsync = promisify(execFile)
    const ffmpeg = (await import('ffmpeg-static')).default
    const sharp = await (await import('../../function/sharp-limit.js')).sharpTerbatas()

    const dir = await mkdtemp(join(tmpdir(), 'oc-meme-'))
    try {
        const masuk = join(dir, 'in.media')
        await writeFile(masuk, imageBuffer)

        // ── ambil frame ───────────────────────────────────────────────────
        // webp animasi & GIF: sharp bisa baca per halaman (`page`/`pages`).
        // ffmpeg build ini cuma bisa frame pertama webp animasi, jadi jangan
        // diandelin buat itu. Video (mp4/webm) tetap lewat ffmpeg.
        const daftarFrame = []
        let meta = null
        try { meta = await sharp(imageBuffer, { animated: true }).metadata() } catch { /* bukan gambar */ }
        const halaman = Number(meta?.pages ?? 1)

        if (halaman > 1) {
            // batasi jumlah frame biar ga ledak (sticker WA pendek)
            const maksFrame = Math.max(1, Math.round(fps * maxDetik))
            const dipakai = Math.min(halaman, maksFrame)
            for (let i = 0; i < dipakai; i++) {
                daftarFrame.push(await sharp(imageBuffer, { page: i, pages: 1 })
                    .resize(maxSisi, maxSisi, { fit: 'inside', withoutEnlargement: true })
                    .png()
                    .toBuffer())
            }
        } else {
            await execFileAsync(ffmpeg, [
                '-y', '-hide_banner', '-loglevel', 'error',
                '-t', String(maxDetik),
                '-i', masuk,
                '-vf', `fps=${fps},scale=${maxSisi}:${maxSisi}:force_original_aspect_ratio=decrease`,
                join(dir, 'in%04d.png')
            ], { timeout: 60000, maxBuffer: 8 * 1024 * 1024 })
            for (const nama of (await readdir(dir)).filter((f) => /^in\d+\.png$/.test(f)).sort()) {
                daftarFrame.push(await readFile(join(dir, nama)))
            }
        }
        if (!daftarFrame.length) throw new Error('media ga bisa dibaca (0 frame)')

        // ── gambar teks di tiap frame ─────────────────────────────────────
        const framePertama = await loadImage(daftarFrame[0])
        const w = framePertama.width
        const h = framePertama.height
        const kanvasKerja = createCanvas(w, h)
        const layout = susunMeme(kanvasKerja.getContext('2d'), { w, h, topText, bottomText })

        const kanvas = createCanvas(w, h)
        const ctx = kanvas.getContext('2d')
        let n = 0
        for (const isi of daftarFrame) {
            const img = await loadImage(isi)
            ctx.clearRect(0, 0, w, h)
            ctx.drawImage(img, 0, 0, w, h)
            gambarMeme(ctx, layout, { w, h })
            await writeFile(join(dir, `out${String(n).padStart(4, '0')}.png`), kanvas.toBuffer('image/png'))
            n++
        }

        // ── encode webp animasi (kalau kebesaran, turunin kualitas) ───────
        const enkode = async (q) => {
            const keluar = join(dir, 'out.webp')
            await execFileAsync(ffmpeg, [
                '-y', '-hide_banner', '-loglevel', 'error',
                '-framerate', String(fps),
                '-i', join(dir, 'out%04d.png'),
                '-c:v', 'libwebp_anim',
                '-lossless', '0',
                '-q:v', String(q),
                '-loop', '0',
                '-preset', 'default',
                '-an', '-vsync', '0',
                keluar
            ], { timeout: 120000, maxBuffer: 8 * 1024 * 1024 })
            return readFile(keluar)
        }
        let buffer = await enkode(quality)
        for (const q of [60, 45, 30]) {
            if (buffer.length <= maksBytes) break
            buffer = await enkode(q)
        }
        if (!buffer?.length) throw new Error('hasil webp animasi kosong')
        return { buffer, frame: n, w, h }
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}

/** deteksi media bergerak dari buffer (webp animasi / gif / video) */
export async function deteksiMediaGerak(buffer) {
    if (!buffer?.length) return false
    const ascii = buffer.subarray(0, 12).toString('latin1')
    if (ascii.slice(4, 8) === 'ftyp') return true                 // mp4/mov
    if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return true // webm
    if (ascii.slice(0, 6) === 'GIF87a' || ascii.slice(0, 6) === 'GIF89a') return true
    // webp: cek chunk ANIM (animasi) / flag VP8X
    if (ascii.slice(0, 4) === 'RIFF' && ascii.slice(8, 12) === 'WEBP') {
        if (buffer.includes('ANIM')) return true
        const flag = buffer.length > 20 ? buffer[20] : 0
        if (flag & 0x02) return true                               // VP8X animation bit
    }
    return false
}

/** mesin yg kepake sekarang (buat info/diagnostik) — canvas doang */
export function mesinUntuk() {
    return 'canvas'
}

/** label mesin buat log */
export function mesinMeme() {
    return 'canvas (@napi-rs/canvas) + font Roboto'
}
