/**
 * media-jalan.js — jalankan render gambar BERAT di proses anak.
 *
 * Skia/libvips nahan memori native sampai proses mati. Jadi render
 * (canvas/sharp) dijalankan lewat lib/function/media-anak.mjs: proses anak
 * naik, kerja, lalu MATI → semua memorinya balik ke OS.
 *
 * Pemakaian:
 *   const png = await jalankanMedia('lib/function/brat.js', 'bratGen', [teks])
 *   const img = await jalankanMedia('lib/handler/makerengines/fakechios.js',
 *                                   'makeFakeChannel', [{ ppBuffer, nama }])
 *
 * Kalau spawn diblokir (ENOENT/EAGAIN) otomatis fallback in-process.
 * Set OC_MEDIA_INPROCESS=1 buat paksa in-process (debug/test).
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const __dirname = dirname(fileURLToPath(import.meta.url))
const ANAK = join(__dirname, 'media-anak.mjs')
const ROOT = join(__dirname, '../..')

function sandi(nilai) {
    if (nilai == null) return nilai
    if (Buffer.isBuffer(nilai) || nilai instanceof Uint8Array) {
        return { __buf: Buffer.from(nilai).toString('base64') }
    }
    if (Array.isArray(nilai)) return nilai.map(sandi)
    if (typeof nilai === 'object') {
        const out = {}
        for (const [k, v] of Object.entries(nilai)) out[k] = sandi(v)
        return out
    }
    return nilai
}

function buka(nilai) {
    if (nilai == null) return nilai
    if (Array.isArray(nilai)) return nilai.map(buka)
    if (typeof nilai === 'object') {
        if (typeof nilai.__buf === 'string') return Buffer.from(nilai.__buf, 'base64')
        const out = {}
        for (const [k, v] of Object.entries(nilai)) out[k] = buka(v)
        return out
    }
    return nilai
}

async function jalankanLangsung(mod, fn, args) {
    const m = await import(pathToFileURL(join(ROOT, mod)).href)
    if (typeof m[fn] !== 'function') throw new Error(`${mod} ga export ${fn}`)
    return m[fn](...args)
}

/**
 * @param {string} mod  path modul dari root project
 * @param {string} fn   nama export
 * @param {any[]} args  argumen (Buffer otomatis disandikan)
 * @param {{timeoutMs?:number}} opts
 */
export async function jalankanMedia(mod, fn, args = [], { timeoutMs = 180000 } = {}) {
    if (process.env.OC_MEDIA_INPROCESS === '1') return jalankanLangsung(mod, fn, args)

    const dir = await mkdtemp(join(tmpdir(), 'oc-media-'))
    try {
        const reqPath = join(dir, 'req.json')
        const outPath = join(dir, 'out.json')
        await writeFile(reqPath, JSON.stringify({ mod, fn, args: sandi(args) }))
        try {
            await execFileAsync(process.execPath, [ANAK, reqPath, outPath], {
                cwd: ROOT,
                timeout: timeoutMs,
                maxBuffer: 32 * 1024 * 1024,
                env: process.env
            })
        } catch (err) {
            const kode = err?.code
            if (kode === 'ENOENT' || kode === 'EAGAIN') {
                return jalankanLangsung(mod, fn, args)
            }
            const pesan = String(err?.stderr || err?.message || err).trim().split('\n').slice(-3).join(' | ')
            throw new Error(`render gagal: ${pesan.slice(0, 300)}`)
        }
        let hasil
        try {
            hasil = JSON.parse(await readFile(outPath, 'utf8'))
        } catch {
            throw new Error('proses render ga ngasih hasil (crash?)')
        }
        if (!hasil.ok) throw new Error(hasil.error ?? 'render gagal')
        return buka(hasil.hasil)
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}
