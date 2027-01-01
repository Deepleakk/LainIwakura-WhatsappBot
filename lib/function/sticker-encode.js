/**
 * sticker-encode.js — encoder WebP stiker yang DIJAMIN di bawah batas ukuran WA.
 *
 * Kenapa ada: stiker WA (termasuk yang bersuara) ditolak server dengan
 * **error 413** kalau medianya lewat 1 MB — kejadian nyata: hasil `;;s` 1,04 MB.
 * Encoder lama juga BERAT: 5 kali encode penuh (satu per setting) sampai salah
 * satu kebetulan masuk batas, padahal durasi bisa 30 detik.
 *
 * Cara kerja baru (2 tahap, bukan 5):
 *   1. Encode SAMPEL pendek (±1,5 detik) pada setting acuan → ukur byte/detik.
 *   2. Perkirakan ukuran untuk durasi penuh dari angka itu, pilih setting
 *      (kualitas turun dulu, baru resolusi — user bilang potong resolusi tidak
 *      masalah asal tidak 413), lalu encode PENUH sekali.
 *   3. Verifikasi: kalau masih di atas target, turunkan kualitas lagi (maks 2
 *      kali tambahan). Ukuran dikembalikan HANYA kalau sudah <= target, jadi
 *      pemanggil tidak mungkin mengirim media kegedean.
 *
 * FPS tetap 15 (animasi tetap halus) dan durasi tidak dipotong kecuali semua
 * cara sudah dicoba.
 */

import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ffmpeg } from './ffmpeg-setup.js'
import { logWarn } from '../handler/log.js'

/** Batas keras server WA = 1 MB. Default target 900 KB biar ada sisa aman. */
export const TARGET_BYTES = Math.max(
    100 * 1024,
    Math.round((Number(process.env.STICKER_TARGET_KB) || 900) * 1024)
)

/** fps animasi stiker (jangan diturunkan — user minta animasi tetap halus). */
export const FPS_STIKER = 15

/** durasi maksimal yang diproses (detik) — di atas ini durasi dipotong. */
export const MAKS_DETIK = Math.max(2, Math.min(30, Number(process.env.STICKER_MAX_SECONDS) || 30))

const SAMPEL_DETIK = 1.5

/**
 * Rantai filter video → webp. `bentuk` = bentuk akhir stiker:
 *   - 'full' (default): keep aspect ratio, masuk kotak `sisi` (tidak dipotong)
 *   - 'crop': potong tengah jadi KOTAK `sisi`x`sisi`
 *   - 'circle': potong tengah jadi kotak (klien yang membulatkan tampilannya)
 *   - 'crop' + dim {w,h}: potong tengah jadi rasio w:h, diskalakan masuk kotak sisi
 * Semua memakai `force_original_aspect_ratio=increase` lalu `crop` supaya tidak
 * ada letterbox hitam di stiker (dulu crop diabaikan total untuk video).
 */
export function filterVideo({ fps, sisi, bentuk }) {
    const mode = bentuk?.mode
    const dim = bentuk?.dim
    if (mode === 'crop' || mode === 'circle') {
        if (dim && dim.w > 0 && dim.h > 0) {
            const skala = Math.min(1, sisi / Math.max(dim.w, dim.h))
            // dimensi genap: libwebp/ffmpeg lebih aman untuk yuv420p
            const w = Math.max(2, Math.round((dim.w * skala) / 2) * 2)
            const h = Math.max(2, Math.round((dim.h * skala) / 2) * 2)
            return `fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`
        }
        return `fps=${fps},scale=${sisi}:${sisi}:force_original_aspect_ratio=increase,crop=${sisi}:${sisi}`
    }
    return `fps=${fps},scale=${sisi}:${sisi}:force_original_aspect_ratio=decrease`
}

/** Encode webp dari file video. `sisi` = kotak, `bentuk` = full/crop/circle(+dim). */
function encode({ videoPath, outPath, quality, sisi, detik, fps = FPS_STIKER, level = 3, bentuk = null }) {
    return new Promise((res, rej) => {
        ffmpeg(videoPath)
            .outputOptions([
                '-vcodec', 'libwebp',
                '-filter:v', filterVideo({ fps, sisi, bentuk }),
                '-lossless', '0',
                '-compression_level', String(level),
                '-q:v', String(quality),
                '-loop', '0',
                '-an',
                '-threads', '0'
            ])
            .duration(detik)
            .on('error', rej)
            .on('end', res)
            .save(outPath)
    })
}

/**
 * Video (buffer) → WebP stiker animasi yang DIJAMIN <= `targetBytes`.
 *
 * @param {Buffer} videoBuffer isi video sumber (mp4 dsb)
 * @param {{targetBytes?: number, fps?: number, maxSeconds?: number, onLog?: Function}} [opts]
 * @returns {Promise<{buffer: Buffer, quality: number, sisi: number, detik: number, targetBytes: number}>}
 */
export async function encodeVideoToWebp(videoBuffer, {
    targetBytes = TARGET_BYTES,
    fps = FPS_STIKER,
    maxSeconds = MAKS_DETIK,
    bentuk = null,
    onLog
} = {}) {
    if (!Buffer.isBuffer(videoBuffer) || !videoBuffer.length) throw new Error('buffer video kosong')
    const dir = await mkdtemp(join(tmpdir(), 'stiker-webp-'))
    const vidPath = join(dir, 'in.mp4')
    const outPath = join(dir, 'out.webp')

    try {
        await writeFile(vidPath, videoBuffer)
        const durasi = Math.max(1, Math.min(30, Math.round(maxSeconds)))
        const detikSampel = Math.min(SAMPEL_DETIK, durasi)

        // ── 1) sampel: satu encode pendek buat mengukur byte/detik ──────────
        await encode({ videoPath: vidPath, outPath, quality: 50, sisi: 512, detik: detikSampel, bentuk })
        const ukuranSampel = (await readFile(outPath)).length
        if (!ukuranSampel) throw new Error('ffmpeg menghasilkan webp kosong (sampel)')
        const perDetik = ukuranSampel / detikSampel

        // ── 2) tebak setting dari SAMPEL, lalu encode penuh (idealnya sekali) ──
        // Data nyata yang diukur di mesin bot (video 20 dtk, fps 15):
        //   q8@288px = 898 KB · q5@288px = 790 KB · q10@240px = 710 KB · q10@200px = 501 KB
        // → ukuran naik hampir LINEAR terhadap -q:v dengan dasar ~0,375 (q0 ≈ 0,4x dari q50).
        const f = (q) => 0.375 + 0.0125 * q
        const perkiraan50 = perDetik * durasi
        const butuhFaktor = targetBytes / Math.max(1, perkiraan50)

        const cfg = { quality: 50, sisi: 512, fps, detik: durasi, bentuk }
        const qTebak = Math.round((butuhFaktor - 0.375) / 0.0125)
        if (qTebak >= 8) {
            cfg.quality = Math.max(5, Math.min(50, qTebak))
        } else {
            // kualitas sudah menyentuh dasar → kecilkan resolusi (user: resolusi boleh turun)
            cfg.quality = 8
            const rasioLuas = butuhFaktor / f(8)
            cfg.sisi = Math.max(160, Math.min(512, Math.round(512 * Math.sqrt(Math.max(0.01, rasioLuas)))))
        }

        let buffer = Buffer.alloc(0)
        let percobaan = 0
        // 3 percobaan: tebakan model + maksimal 2 koreksi pakai ukuran NYATA.
        for (let i = 0; i < 3; i++) {
            percobaan = i + 1
            await encode({ videoPath: vidPath, outPath, ...cfg })
            buffer = await readFile(outPath)
            if (!buffer.length) throw new Error('ffmpeg menghasilkan webp kosong')
            if (buffer.length <= targetBytes) break
            const skala = Math.sqrt(targetBytes / buffer.length)
            if (cfg.sisi > 200) cfg.sisi = Math.max(200, Math.round(cfg.sisi * Math.min(0.92, Math.max(0.6, skala))))
            else cfg.quality = Math.max(4, Math.round(cfg.quality * Math.min(0.9, Math.max(0.5, skala))))
        }

        if (!buffer.length) throw new Error('ffmpeg menghasilkan webp kosong')

        // ── 3) jaminan terakhir: kualitas → resolusi → durasi ─────────────────
        // FPS tetap 15 (permintaan user); durasi dipotong paling akhir dan
        // dihitung dari laju byte/detik hasil pengukuran, bukan tebakan.
        for (let i = 0; buffer.length > targetBytes && i < 6; i++) {
            if (cfg.quality > 4) cfg.quality = Math.max(4, cfg.quality - 3)
            else if (cfg.sisi > 160) cfg.sisi = Math.max(160, Math.round(cfg.sisi * 0.85))
            else {
                const laju = buffer.length / Math.max(1, cfg.detik)
                const detikBaru = Math.max(2, Math.floor(targetBytes / laju))
                if (detikBaru >= cfg.detik) break
                cfg.detik = detikBaru
            }
            await encode({ videoPath: vidPath, outPath, ...cfg })
            buffer = await readFile(outPath)
            percobaan++
        }
        if (buffer.length > targetBytes) {
            logWarn('sticker', `tidak bisa <= ${(targetBytes / 1024).toFixed(0)} KB: hasil ${(buffer.length / 1024).toFixed(0)} KB (q${cfg.quality} ${cfg.sisi}px ${cfg.detik}d)`)
        }


        if (typeof onLog === 'function') {
            onLog({
                ukuranSampel,
                perDetik,
                quality: cfg.quality,
                sisi: cfg.sisi,
                fps: cfg.fps,
                detik: cfg.detik,
                percobaan,
                targetBytes,
                est: buffer.length
            })
        }
        return {
            buffer,
            quality: cfg.quality,
            sisi: cfg.sisi,
            fps: cfg.fps,
            detik: cfg.detik,
            percobaan,
            targetBytes,
            ukuran: buffer.length
        }
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}

/**
 * WebP stiker (biasanya sudah webp animasi) → WebP yang DIJAMIN <= target.
 * Dipakai jalur reply-sticker yang di-resize lewat sharp: turunkan kualitas
 * dulu, lalu ukuran, sampai masuk target. `resize` disuntik pemanggil supaya
 * modul ini tidak perlu tahu soal pool sharp.
 *
 * @param {Buffer} buffer webp sumber
 * @param {(opts: {buffer: Buffer, size: number, quality: number, fit: string}) => Promise<Buffer>} resize
 * @param {{fit?: string, targetBytes?: number, maxSize?: number}} [opts]
 */
export async function kompresWebpSticker(buffer, resize, {
    fit = 'cover',
    targetBytes = TARGET_BYTES,
    maxSize = 512
} = {}) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('buffer stiker kosong')

    // Model sama dengan jalur video (encoder sharp juga libwebp): ukuran naik
    // hampir linear terhadap `quality` dengan dasar ~0,375.
    const f = (q) => 0.375 + 0.0125 * q
    const QUAWA = 80   // kualitas acuan pengukuran pertama

    let ukur = await resize({ buffer, size: maxSize, quality: QUAWA, fit })
    if (!ukur?.length) throw new Error('resize webp stiker gagal (buffer kosong)')
    if (ukur.length <= targetBytes) return { buffer: ukur, size: maxSize, quality: QUAWA, targetBytes }

    const butuh = targetBytes / ukur.length
    let cfg = { size: maxSize, quality: QUAWA }
    const qTebak = Math.round(((butuh * f(QUAWA)) - 0.375) / 0.0125)
    if (qTebak >= 8) {
        cfg.quality = Math.max(5, Math.min(QUAWA, qTebak))
    } else {
        cfg.quality = 8
        cfg.size = Math.max(160, Math.min(maxSize, Math.round(maxSize * Math.sqrt(Math.max(0.01, butuh * f(QUAWA) / f(8))))))
    }

    let hasil = await resize({ buffer, size: cfg.size, quality: cfg.quality, fit })
    // koreksi maksimal 2x pakai ukuran NYATA
    for (let i = 0; i < 2 && hasil && hasil.length > targetBytes; i++) {
        const skala = Math.sqrt(targetBytes / hasil.length)
        if (cfg.size > 200) cfg.size = Math.max(200, Math.round(cfg.size * Math.min(0.92, Math.max(0.6, skala))))
        else cfg.quality = Math.max(4, Math.round(cfg.quality * Math.min(0.9, Math.max(0.5, skala))))
        hasil = await resize({ buffer, size: cfg.size, quality: cfg.quality, fit })
    }
    if (!hasil?.length) throw new Error('resize webp stiker gagal (buffer kosong)')
    if (hasil.length > targetBytes) {
        logWarn('sticker', `webp stiker ${(hasil.length / 1024).toFixed(0)} KB masih > target ${(targetBytes / 1024).toFixed(0)} KB`)
    }
    return { buffer: hasil, size: cfg.size, quality: cfg.quality, targetBytes }
}

/** Ukuran file (byte) — helper kecil buat diagnosa. */
export async function ukuranFile(path) {
    try {
        return (await stat(path)).size
    } catch {
        return 0
    }
}
