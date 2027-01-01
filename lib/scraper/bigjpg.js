/**
 * bigjpg.js — Upscale gambar via bigjpg.com
 * Creator: Deepleakk
 * 
 * Modif dari versi original (file path only) → support Buffer + URL juga.
 * Flow: sign_upload → PUT ke Aliyun OSS → buat task → polling hasil
 *
 * @param {string|Buffer} input  - file path, Buffer, atau URL gambar
 * @param {Object} options
 * @param {'art'|'photo'} [options.style='art']  - art=anime/ilustrasi, photo=foto realis
 * @param {'-1'|'0'|'1'|'2'|'3'} [options.noise='3']  - noise reduction level
 * @param {'1'|'2'} [options.x2='2']  - '1'=2x, '2'=4x
 */

import axios from 'axios'

const BASE = 'https://bigjpg.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const delay = ms => new Promise(r => setTimeout(r, ms))

async function resolveBuffer(input) {
    if (Buffer.isBuffer(input)) {
        return { buffer: input, filename: 'image.jpg', mimetype: 'image/jpeg' }
    }

    if (typeof input === 'string') {
        // URL
        if (input.startsWith('http')) {
            const res = await axios.get(input, { responseType: 'arraybuffer', timeout: 30000 })
            const mime = res.headers['content-type']?.split(';')[0] || 'image/jpeg'
            const ext = mime.includes('png') ? 'png' : 'jpg'
            return { buffer: Buffer.from(res.data), filename: `image.${ext}`, mimetype: mime }
        }

        // file path
        const { readFileSync, existsSync, statSync } = await import('node:fs')
        const { basename } = await import('node:path')
        if (!existsSync(input)) throw new Error(`File tidak ditemukan: ${input}`)
        const buffer = readFileSync(input)
        const filename = basename(input)
        const mimetype = filename.endsWith('.png') ? 'image/png' : 'image/jpeg'
        return { buffer, filename, mimetype }
    }

    throw new Error('Input harus Buffer, URL string, atau file path')
}

export async function upscale(input, {
    style = 'art',
    noise = '3',
    x2 = '2',
} = {}) {
    const { buffer, filename, mimetype } = await resolveBuffer(input)
    const fileSize = buffer.length

    // 1. Signed upload URL dari Aliyun OSS
    const signRes = await axios.post(
        `${BASE}/api/sign_upload`,
        `filename=${encodeURIComponent(filename)}&filetype=${encodeURIComponent(mimetype)}`,
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, 'Referer': `${BASE}/` } }
    )

    const { url: uploadUrl, fileurl } = signRes.data
    if (!uploadUrl || !fileurl) throw new Error('Gagal dapat signed upload URL')

    // 2. Upload ke Aliyun OSS via PUT
    await axios.put(uploadUrl, buffer, {
        headers: { 'Content-Type': mimetype, 'Content-Length': fileSize }
    })

    // 3. Buat task upscale
    const conf = JSON.stringify({ x2, style, noise, file_name: filename, files_size: fileSize, input: fileurl })
    const taskRes = await axios.post(
        `${BASE}/task`,
        `conf=${encodeURIComponent(conf)}`,
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, 'Referer': `${BASE}/` } }
    )

    if (taskRes.data.status !== 'ok') throw new Error('Gagal buat task upscale')
    const taskId = taskRes.data.info

    // 4. Polling hasil — tiap 5 detik, max 150 detik
    const fids = encodeURIComponent(JSON.stringify([taskId]))
    for (let i = 0; i < 30; i++) {
        await delay(5000)
        const pollRes = await axios.get(`${BASE}/free?fids=${fids}`, {
            headers: { 'User-Agent': UA, 'Referer': `${BASE}/` }
        })
        const result = pollRes.data[taskId]
        if (!result) continue
        const [status, url, size] = result
        if (status === 'success') {
            return {
                task_id: taskId,
                download: url,
                result_size: parseInt(size) || null,
                style,
                noise,
                scale: `${Math.pow(2, parseInt(x2))}x`,
            }
        }
        if (status === 'error') throw new Error('Upscale gagal di server bigjpg')
        // pending/processing → lanjut
    }

    throw new Error('Timeout — upscale tidak selesai dalam 150 detik')
}
