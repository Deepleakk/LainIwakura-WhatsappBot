/**
 * audio-tag.js — tanam JUDUL + THUMBNAIL ke dalam file audio.
 *
 * Permintaan owner 2026-12-13: "biar bisa download audio yg langsung ada
 * thumbnail nya di dalem audio nya dan biar nama audio ga kustom".
 *
 * Jadi file audio yang dikirim bot punya:
 *   • metadata `title`  = judul ASLI (bukan nama situs / nama random)
 *   • metadata `artist` = pembuat/author (kalau ada)
 *   • thumbnail         = ditempel sebagai cover (attached picture)
 *
 * Cara kerjanya: ffmpeg dengan `-c copy` — TIDAK re-encode audio, jadi kualitas
 * utuh dan cepat (~1 detik). Binary ffmpeg diambil dari `ffbin.js` (yang sudah
 * tahan kondisi panel: symlink rusak / postinstall ke-skip).
 *
 * Hasil uji 2026-12-13: mp3 TikTok + cover → judul & cover kebaca balik lewat
 * ffprobe (`format.tags.title`, stream video `attached_pic`).
 */
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cariFfmpeg, cariFfprobe } from './ffbin.js'

/** Jalankan ffmpeg, balikin stderr (buat diagnosa kalau gagal). */
function jalankanFfmpeg(bin, args, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
        const anak = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] })
        let stderr = ''
        const timer = setTimeout(() => {
            try { anak.kill('SIGKILL') } catch { /* sudah mati */ }
            reject(new Error(`ffmpeg timeout ${timeoutMs}ms`))
        }, timeoutMs)
        anak.stderr.on('data', (d) => { stderr += String(d) })
        anak.on('error', (err) => { clearTimeout(timer); reject(err) })
        anak.on('close', (code) => {
            clearTimeout(timer)
            if (code === 0) resolve(stderr)
            else reject(new Error(`ffmpeg exit ${code}: ${stderr.split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 200)}`))
        })
    })
}

/** Tebak wadah audio dari magic bytes. */
export function tebakWadah(buf) {
    const b = Buffer.from(buf ?? [])
    if (b.length < 12) return 'unknown'
    if (b.toString('ascii', 0, 3) === 'ID3') return 'mp3'
    if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3'
    if (b.toString('ascii', 4, 8) === 'ftyp') {
        const merek = b.toString('ascii', 8, 12)
        return merek.startsWith('M4A') || merek.startsWith('mp42') ? 'm4a' : 'mp4'
    }
    if (b.toString('ascii', 0, 4) === 'OggS') return 'ogg'
    return 'unknown'
}

/** Bersihin nama file: buang karakter yang bikin ffmpeg/FS rewel. */
export function namaAman(teks, fallback = 'audio') {
    const bersih = String(teks ?? '')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120)
    return bersih || fallback
}

/**
 * Tanam judul/artist/cover ke buffer audio.
 *
 * @param {Buffer} audio buffer audio (mp3/m4a)
 * @param {{ title?: string, artist?: string, cover?: Buffer|null }} opsi
 * @returns {Promise<Buffer>} buffer audio baru (atau buffer asli kalau gagal total)
 */
export async function tanamCoverDanJudul(audio, { title = '', artist = '', cover = null } = {}) {
    const isi = Buffer.from(audio ?? [])
    if (!isi.length) throw new Error('buffer audio kosong')
    if (!title && !artist && !cover) return isi

    const bin = cariFfmpeg()
    if (!bin) throw new Error('ffmpeg nggak ketemu — nggak bisa nempelin thumbnail')

    const wadah = tebakWadah(isi)
    const dir = await mkdtemp(join(tmpdir(), 'audiotag-'))
    const masuk = join(dir, `in.${wadah === 'm4a' ? 'm4a' : 'mp3'}`)
    const sampul = join(dir, 'cover.jpg')
    const keluar = join(dir, `out.${wadah === 'm4a' ? 'm4a' : 'mp3'}`)

    try {
        await writeFile(masuk, isi)

        const args = ['-y', '-i', masuk]
        const adaCover = Buffer.isBuffer(cover) && cover.length > 0
        if (adaCover) {
            await writeFile(sampul, cover)
            args.push('-i', sampul)
        }

        // salin audio apa adanya (tanpa re-encode), cover ditempel sebagai gambar
        args.push('-map', '0:a')
        if (adaCover) args.push('-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic')
        args.push('-c:a', 'copy')

        if (wadah === 'm4a') {
            args.push('-movflags', '+faststart')
        } else {
            args.push('-id3v2_version', '3')
        }
        if (title) args.push('-metadata', `title=${namaAman(title)}`)
        if (artist) args.push('-metadata', `artist=${namaAman(artist)}`)
        if (adaCover) {
            args.push('-metadata:s:v', 'title=Album cover')
            args.push('-metadata:s:v', 'comment=Cover (front)')
        }
        args.push(keluar)

        await jalankanFfmpeg(bin, args)
        const hasil = await readFile(keluar)
        if (!hasil.length) throw new Error('hasil ffmpeg kosong')
        return hasil
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}

/** Baca balik tag + ada tidaknya cover (buat tes/diagnosa). */
export async function bacaTagAudio(audio) {
    const probe = cariFfprobe()
    if (!probe) throw new Error('ffprobe nggak ketemu')
    const dir = await mkdtemp(join(tmpdir(), 'audiotag-'))
    const file = join(dir, 'cek.mp3')
    try {
        await writeFile(file, Buffer.from(audio ?? []))
        const json = await new Promise((resolve, reject) => {
            const anak = spawn(probe, ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', file])
            let out = ''
            anak.stdout.on('data', (d) => { out += String(d) })
            anak.on('error', reject)
            anak.on('close', () => {
                try { resolve(JSON.parse(out)) } catch (e) { reject(new Error('ffprobe bukan json: ' + out.slice(0, 120))) }
            })
        })
        const tag = json?.format?.tags ?? {}
        const cover = (json?.streams ?? []).some((st) => st.codec_type === 'video' && Number(st.disposition?.attached_pic) === 1)
        return {
            title: tag.title ?? null,
            artist: tag.artist ?? null,
            durasi: Number(json?.format?.duration) || 0,
            punyaCover: cover
        }
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}
