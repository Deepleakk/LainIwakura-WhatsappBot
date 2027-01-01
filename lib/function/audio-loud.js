/**
 * audio-loud.js — ukur KERASNYA audio (peak dBFS) pakai ffmpeg.
 *
 * Dipakai `.antiloudsticker`: stiker bersuara dicek dulu, kalau peak-nya lewat
 * batas grup → pesannya dihapus.
 *
 * Caranya: `ffmpeg -i <file> -af volumedetect -f null -` lalu baca baris
 * `max_volume: -3.2 dB` dari stderr. Peak 0 dB = mentok (kemungkinan clipping),
 * makin negatif makin pelan. Jadi "terlalu keras" = nilai peak > batas
 * (mis. batas -3 → peak -1.2 dB dianggap lewat).
 *
 * Catatan: `volumedetect` mengukur PEAK, bukan loudness rata-rata (LUFS).
 * Untuk tujuan "stiker jangan ngejedug", peak lebih relevan dan lebih cepat.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cariFfmpeg } from './ffbin.js'

/** Jalankan ffmpeg dan balikin stderr (volumedetect nulis hasilnya ke stderr). */
function jalankan(bin, args, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        const anak = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] })
        let stderr = ''
        const timer = setTimeout(() => {
            try { anak.kill('SIGKILL') } catch { /* sudah mati */ }
            reject(new Error(`ffmpeg timeout ${timeoutMs}ms`))
        }, timeoutMs)
        anak.stderr.on('data', (d) => { stderr += String(d) })
        anak.on('error', (err) => { clearTimeout(timer); reject(err) })
        anak.on('close', () => { clearTimeout(timer); resolve(stderr) })
    })
}

/**
 * Ukur peak audio.
 * @param {Buffer} audio
 * @param {{ ekstensi?: string }} [opts] ekstensi file sementara (default .ogg)
 * @returns {Promise<{ maxDb: number, meanDb: number|null } | null>} null kalau nggak kebaca
 */
export async function ukurMaxDb(audio, { ekstensi = 'ogg' } = {}) {
    const isi = Buffer.from(audio ?? [])
    if (!isi.length) return null
    const bin = cariFfmpeg()
    if (!bin) throw new Error('ffmpeg nggak ketemu — nggak bisa ukur audio')

    const dir = await mkdtemp(join(tmpdir(), 'loud-'))
    const file = join(dir, `in.${ekstensi}`)
    try {
        await writeFile(file, isi)
        const stderr = await jalankan(bin, [
            '-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'
        ])
        const max = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr)
        const mean = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr)
        if (!max) return null
        return {
            maxDb: Number(max[1]),
            meanDb: mean ? Number(mean[1]) : null
        }
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}

/** Ambil audioMessage dari StickerMessage (stiker bersuara). */
export function ambilAudioStiker(stickerMessage) {
    const audio = stickerMessage?.audioMessage
    if (!audio || typeof audio !== 'object') return null
    return audio
}

/** Tebak ekstensi dari mimetype audioMessage. */
export function ekstensiAudio(audioMessage) {
    const mime = String(audioMessage?.mimetype ?? '').toLowerCase()
    if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3'
    if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'm4a'
    if (mime.includes('wav')) return 'wav'
    return 'ogg'
}