/**
 * media-anak.mjs — PROSES ANAK buat kerja berat gambar (canvas/Skia, sharp).
 *
 * Kenapa: Skia (@napi-rs/canvas) & libvips (sharp) itu native. Sekali
 * ke-load, memorinya nempel di proses sampai prosesnya mati — ga bisa
 * dibalikin V8 GC. Kalau kerja berat dijalankan di proses bot, RSS naik
 * ~40-60 MB dan tinggal di situ selamanya.
 *
 * Solusi: semua render berat dijalankan DI SINI (proses terpisah), lalu
 * prosesnya mati → SELURUH memori (native + heap) balik ke OS.
 *
 * Dipanggil lib/function/media-jalan.js:
 *   node media-anak.mjs <file-request.json> <file-hasil.json>
 * Request: { mod, fn, args: [...] } — Buffer disandikan {__buf: base64}.
 * Hasil  : { ok: true, hasil } / { ok: false, error }
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

/** Buffer/Uint8Array → {__buf}; objek/array rekursif */
function sandi(nilai, keAtas = false) {
    if (nilai == null) return nilai
    if (Buffer.isBuffer(nilai) || nilai instanceof Uint8Array) {
        return { __buf: Buffer.from(nilai).toString('base64') }
    }
    if (Array.isArray(nilai)) return nilai.map((v) => sandi(v))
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

const [reqPath, outPath] = process.argv.slice(2)
let hasil
try {
    const req = JSON.parse(await readFile(reqPath, 'utf8'))
    const modPath = join(ROOT, req.mod)
    const mod = await import(pathToFileURL(modPath).href)
    const fn = mod[req.fn]
    if (typeof fn !== 'function') throw new Error(`${req.mod} ga export fungsi ${req.fn}`)
    const args = buka(req.args ?? [])
    const keluaran = await fn(...args)
    hasil = { ok: true, hasil: sandi(keluaran) }
} catch (err) {
    hasil = { ok: false, error: String(err?.message ?? err), stack: String(err?.stack ?? '') }
}
await writeFile(outPath, JSON.stringify(hasil))
