/**
 * pure/brat.js — render "brat" (PNG & video) pakai @napi-rs/canvas ROOT saja.
 *
 * KUMPULAN RENDER MURNI: input teks → output Buffer. Ga ada efek samping ke
 * proses pemanggil, dan **tidak ada import berat di top-level** — `@napi-rs/canvas`
 * & `ffmpeg-static` di-import lazy DI DALAM fungsi. Jadi modul ini bisa dibaca
 * main thread (buat info/wrapper) tanpa ikut nge-load Skia ke RSS bot.
 * Yang manggil: `lib/worker/jobs/brat.js` (di dalam child process pool) dan
 * `lib/function/brat.js` (wrapper + jalur darurat MEDIA_INPROCESS=1).
 *
 * Kenapa ga pakai paket `brat-canvas`: paket itu bawa @napi-rs/canvas 0.1.x
 * SENDIRI → Skia KEDUA ke-load (puluhan MB, ga pernah dilepas). Tampilan di
 * sini disamain: kanvas 500×500, latar putih, teks hitam Arial Narrow, ukuran
 * font auto mengecil biar muat.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const UKURAN_BRAT = 500

/**
 * Font dari assets repo. `process.cwd()` dipertahankan (perilaku lama: bot
 * dijalanin dari root repo), tapi kalau cwd-nya beda kita fallback ke path
 * relatif modul ini — anak proses pool mewarisi cwd parent, jadi dua-duanya
 * nunjuk file yang sama.
 */
const FONT_BRAT = (() => {
    const dariCwd = join(process.cwd(), 'assets', 'fonts', 'arialnarrow.ttf')
    if (existsSync(dariCwd)) return dariCwd
    const dariModul = join(dirname(fileURLToPath(import.meta.url)), '../../..', 'assets', 'fonts', 'arialnarrow.ttf')
    return existsSync(dariModul) ? dariModul : dariCwd
})()
const FONT_FALLBACK = 'sans-serif'
let _siap = false

async function kanvas() {
    const { GlobalFonts, createCanvas, loadImage } = await import('@napi-rs/canvas')
    if (!_siap) {
        _siap = true
        try {
            if (existsSync(FONT_BRAT)) GlobalFonts.registerFromPath(FONT_BRAT, 'BratNarrow')
        } catch { /* fallback sans */ }
    }
    return { createCanvas, loadImage, font: GlobalFonts.has('BratNarrow') ? '"BratNarrow", ' + FONT_FALLBACK : FONT_FALLBACK }
}

/** pecah teks jadi baris sesuai lebar kanvas */
function pecahBaris(ctx, teks, maxWidth) {
    const hasil = []
    for (const baris of String(teks).split('\n')) {
        const kata = baris.split(/\s+/).filter(Boolean)
        if (!kata.length) continue
        let kini = ''
        for (const k of kata) {
            const coba = kini ? `${kini} ${k}` : k
            if (ctx.measureText(coba).width > maxWidth && kini) {
                hasil.push(kini)
                kini = k
            } else kini = coba
        }
        if (kini) hasil.push(kini)
    }
    return hasil
}

/** cari ukuran font terbesar yang muat (8..130) */
function susun(ctx, teks, font, { w, h, pad }) {
    const maxWidth = w - pad * 2
    const maxHeight = h - pad * 2
    for (let ukuran = 130; ukuran >= 8; ukuran -= 2) {
        ctx.font = `400 ${ukuran}px ${font}`
        const baris = pecahBaris(ctx, teks, maxWidth)
        if (!baris.length) continue
        const tinggi = baris.length * ukuran * 1.08
        const lebarOk = baris.every((b) => ctx.measureText(b).width <= maxWidth)
        if (lebarOk && tinggi <= maxHeight) return { baris, ukuran }
    }
    ctx.font = `400 8px ${font}`
    return { baris: pecahBaris(ctx, teks, maxWidth), ukuran: 8 }
}

function gambar(ctx, susun2, font, { w, h, pad = 20 }) {
    const { baris, ukuran } = susun2
    ctx.font = `400 ${ukuran}px ${font}`
    ctx.fillStyle = '#000000'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // Brat asli: teks MULAI DARI ATAS kanvas, bukan di tengah vertikal.
    // (Keluhan user 2026-12-12: "brat teks ga mulai dari atas canvas".)
    let y = pad + (ukuran * 1.08) / 2
    for (const b of baris) {
        ctx.fillText(b, w / 2, y)
        y += ukuran * 1.08
    }
}

/**
 * Render teks brat jadi PNG.
 * @param {string} teks
 * @returns {Promise<Buffer>} PNG
 */
export async function bratGen(teks) {
    const { createCanvas, font } = await kanvas()
    const w = UKURAN_BRAT, h = UKURAN_BRAT
    const canvas = createCanvas(w, h)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    const PAD = 20
    const susun2 = susun(ctx, String(teks ?? ''), font, { w, h, pad: PAD })
    gambar(ctx, susun2, font, { w, h, pad: PAD })
    return canvas.toBuffer('image/png')
}

/**
 * Render brat "diketik" jadi video MP4 (H.264).
 *
 * Tiap kata muncul BERURUTAN lalu DITAHAN `jedaPerKata` detik sebelum kata
 * berikutnya (default 2 detik). Kata terakhir juga ditahan — jadi durasi
 * total ≈ jumlah kata × jeda.
 *
 * @param {string} teks
 * @param {{jedaPerKata?:number, fps?:number}} opts
 * @returns {Promise<Buffer>} MP4
 */
export async function bratVid(teks, { jedaPerKata = 2, fps = 25 } = {}) {
    const { createCanvas, font } = await kanvas()
    const w = UKURAN_BRAT, h = UKURAN_BRAT
    const kalimat = String(teks ?? '')
    const potongan = kalimat.split(/\s+/).filter(Boolean)
    if (!potongan.length) throw new Error('teks kosong')
    // ukuran font dikunci dari kalimat PENUH biar ga "meloncat" tiap kata nambah
    const ukuranFinal = susun(createCanvas(w, h).getContext('2d'), kalimat, font, { w, h, pad: 20 })

    const dir = await mkdtemp(join(tmpdir(), 'oc-brat-'))
    try {
        // 1 frame per kata (teks kumulatif), lama tampil diatur lewat concat
        const daftarFrame = []
        for (let i = 0; i < potongan.length; i++) {
            const canvas = createCanvas(w, h)
            const ctx = canvas.getContext('2d')
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, w, h)
            const kataTampil = potongan.slice(0, i + 1).join(' ')
            ctx.font = `400 ${ukuranFinal.ukuran}px ${font}`
            ctx.fillStyle = '#000000'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            const baris = pecahBaris(ctx, kataTampil, w - 40)
            const tinggi = baris.length * ukuranFinal.ukuran * 1.08
            let y = (h - tinggi) / 2 + (ukuranFinal.ukuran * 1.08) / 2
            for (const b of baris) {
                ctx.fillText(b, w / 2, y)
                y += ukuranFinal.ukuran * 1.08
            }
            const nama = join(dir, `f${String(i).padStart(4, '0')}.png`)
            await writeFile(nama, canvas.toBuffer('image/png'))
            daftarFrame.push(nama)
        }

        // manifest concat: tiap frame dapat durasi `jedaPerKata` (termasuk terakhir)
        const jeda = Math.max(0.2, Number(jedaPerKata) || 2)
        const baris = []
        for (const f of daftarFrame) {
            baris.push(`file '${f.replace(/'/g, "'\\''")}'`)
            baris.push(`duration ${jeda}`)
        }
        // ffmpeg butuh file terakhir diulang biar durasinya dihormati
        baris.push(`file '${daftarFrame[daftarFrame.length - 1].replace(/'/g, "'\\''")}'`)
        const manifest = join(dir, 'frames.txt')
        await writeFile(manifest, baris.join('\n') + '\n')

        const bin = (await import('ffmpeg-static')).default
        const out = join(dir, 'out.mp4')
        await execFileAsync(bin, [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-f', 'concat', '-safe', '0',
            '-i', manifest,
            '-vsync', 'cfr',
            '-r', String(fps),
            '-c:v', 'libx264',
            '-pix_fmt', 'yuv420p',
            '-movflags', '+faststart',
            out
        ], { timeout: 180000, maxBuffer: 16 * 1024 * 1024 })
        return await readFile(out)
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}
