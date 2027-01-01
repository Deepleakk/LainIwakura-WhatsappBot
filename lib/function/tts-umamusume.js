/**
 * tts-umamusume.js — TTS karakter Umamusume (api-cloud.my.id).
 *
 * Endpoint: GET https://api-cloud.my.id/tts/umamusume?text=&character=<id>&language=mix&speed=1
 * Response: { status, result: { text, character, language, speed, audio_url }, quota }
 *
 * BAHASA: owner 2026-12-15 → FIX **"mix"** (bukan per-bahasa), biar command
 * nggak kebanyakan.
 */
import axios from 'axios'
import crypto from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile, readFile, unlink } from 'node:fs/promises'
import ffmpeg from 'fluent-ffmpeg'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from '@ffprobe-installer/ffprobe'

ffmpeg.setFfmpegPath(ffmpegStatic)
ffmpeg.setFfprobePath(ffprobeStatic.path ?? ffprobeStatic)

const API = 'https://api-cloud.my.id/tts/umamusume'

/**
 * @param {{teks:string, character:number|string, speed?:number}} opsi
 * @returns {Promise<{audio:Buffer, namaKarakter:string, mimetype:string}>}
 */
export async function ttsUmamusume({ teks, character, speed = 1 } = {}) {
    const isi = String(teks ?? '').trim()
    if (!isi) throw new Error('teksnya kosong')
    if (!character) throw new Error('karakternya belum dipilih')

    const r = await axios.get(API, {
        params: { text: isi.slice(0, 500), character, language: 'mix', speed },
        timeout: 45000,
        validateStatus: () => true
    })
    if (r.status === 429) throw new Error('kena rate limit TTS, coba lagi nanti')
    const d = r.data
    if (!d?.status || !d?.result?.audio_url) {
        throw new Error(String(d?.error ?? 'TTS gagal (response nggak ada audio_url)').slice(0, 120))
    }

    const audio = await axios.get(d.result.audio_url, {
        responseType: 'arraybuffer',
        timeout: 60000,
        maxContentLength: 20 * 1024 * 1024
    })
    const buf = Buffer.from(audio.data)
    if (!buf.length) throw new Error('audio kosong dari server TTS')

    const asli = String(audio.headers?.['content-type'] ?? 'audio/wav')

    // convert ke OGG/Opus biar bisa jadi VOICE NOTE (ptt) — kalau gagal,
    // kirim apa adanya sebagai audio biasa (masih kedengeran).
    try {
        const { ogg, detik } = await keOpusOgg(buf)
        return {
            audio: ogg,
            detik,
            namaKarakter: String(d.result.character ?? ''),
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true
        }
    } catch {
        return {
            audio: buf,
            detik: 0,
            namaKarakter: String(d.result.character ?? ''),
            mimetype: asli.startsWith('audio/') ? asli : 'audio/wav',
            ptt: false
        }
    }
}

export default { ttsUmamusume }

/**
 * WAV → OGG/Opus (mono 16kHz) — SYARAT voice note WA.
 *
 * BUG yang dibenerin 2026-12-16 (owner: "tts ga ngirim audio padahal reactnya
 * berhasil"): TTS Umamusume balikin **WAV**, dan WAV dikirim sebagai `ptt: true`.
 * WA cuma mau voice note = OGG/Opus → payload-nya diterima tapi NGGAK dirender.
 */
export async function keOpusOgg(wav) {
    const id = crypto.randomBytes(6).toString('hex')
    const masuk = join(tmpdir(), `tts-in-${id}.wav`)
    const keluar = join(tmpdir(), `tts-out-${id}.ogg`)
    await writeFile(masuk, wav)
    try {
        await new Promise((resolve, reject) => {
            ffmpeg(masuk)
                .noVideo()
                .audioChannels(1)
                .audioFrequency(16000)
                .audioCodec('libopus')
                .audioBitrate('32k')
                .outputOptions(['-avoid_negative_ts', 'make_zero'])
                .format('ogg')
                .save(keluar)
                .on('end', resolve)
                .on('error', reject)
        })
        const ogg = await readFile(keluar)
        const detik = await new Promise((resolve) => {
            ffmpeg.ffprobe(keluar, (err, data) => {
                const s = Number(data?.format?.duration)
                resolve(Number.isFinite(s) ? Math.max(1, Math.round(s)) : 1)
            })
        })
        return { ogg, detik }
    } finally {
        unlink(masuk).catch(() => {})
        unlink(keluar).catch(() => {})
    }
}
