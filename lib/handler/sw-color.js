/**
 * sw-color.js — warna background untuk status teks (swgc / swbot).
 *
 * ⚠️ TEMUAN PROTOKOL: zapo-js (dan baileys di repo ini) NGGAK punya field
 * warna untuk status/chatt: `proto.Message.ExtendedTextMessage` di zapo cuma
 * `{ text, endCardTiles }` — ga ada `backgroundArgb`/`textArgb`/`font` yang
 * dipakai WA Web buat status teks berwarna. Jadi kirim objek berisi
 * `backgroundArgb` TIDAK ngaruh (dibuang encoder, status tetap default hijau).
 *
 * Solusi yang PASTI jalan: warna dipakai buat RENDER PNG (teks di atas
 * background warna, ukuran 1080x1920 ala status) → dikirim sebagai status
 * FOTO. Hasilnya kebaca di semua klien WA, tanpa protokol rahasia.
 *
 * Aturan input (sesuai permintaan owner):
 *   `.swgc teks|#ff0000`  → wajib pakai `#`; `ff0000` tanpa `#` DITOLAK
 *   nama warna umum (red, biru, hijau, kuning, hitam, putih, abu, orange,
 *   ungu, pink, tosca, navy, maroon) juga diterima — biar ga rempong.
 */
import { unescapeNewline } from '../function/sticker.js'

/** nama warna umum → #rrggbb */
const NAMA = {
    merah: '#ff0000', red: '#ff0000', biru: '#0000ff', blue: '#0000ff',
    hijau: '#00a651', green: '#00a651', kuning: '#ffd400', yellow: '#ffd400',
    hitam: '#000000', black: '#000000', putih: '#ffffff', white: '#ffffff',
    abu: '#808080', gray: '#808080', grey: '#808080',
    orange: '#ff8c00', oranye: '#ff8c00', ungu: '#8000ff', purple: '#8000ff',
    pink: '#ff4fa3', tosca: '#00c2b8', navy: '#001f5b', maroon: '#800000'
}

/**
 * Parse string warna.
 * @param {string} teks
 * @returns {{ok:true, hex:string} | {ok:false, alasan:string}}
 */
export function parseWarna(teks) {
    const s = String(teks ?? '').trim()
    if (!s) return { ok: false, alasan: 'warna kosong' }
    const nama = NAMA[s.toLowerCase()]
    if (nama) return { ok: true, hex: nama }
    if (/^#[0-9a-f]{6}$/i.test(s)) return { ok: true, hex: s.toLowerCase() }
    if (/^#[0-9a-f]{3}$/i.test(s)) {
        // #f00 → #ff0000
        const r = s[1], g = s[2], b = s[3]
        return { ok: true, hex: `#${r}${r}${g}${g}${b}${b}`.toLowerCase() }
    }
    if (/^[0-9a-f]{6}$/i.test(s)) {
        return { ok: false, alasan: `warna harus pakai \`#\` — tulis \`#${s}\`, bukan \`${s}\`` }
    }
    return { ok: false, alasan: `warna ga valid: \`${s}\` (contoh: \`#ff0000\`)` }
}

/** teks terang? → teks di atasnya pakai hitam */
export function teksKontras(hex) {
    const h = String(hex ?? '#ffffff').replace('#', '')
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16)
    // luminance sederhana (sRGB)
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    return lum > 0.6 ? '#000000' : '#ffffff'
}

/**
 * Pecah argumen gaya `<teks>|<color>` (spasi sebelum/sesudah `|` diabaikan).
 * Kalau `|` ga ada → color null (status tetap teks biasa).
 * @returns {{teks:string, color:(string|null), warnaSalah:(string|null)}}
 */
export function pisahTeksWarna(raw) {
    const teks = String(raw ?? '')
    const i = teks.lastIndexOf('|')
    if (i === -1) return { teks: teks.trim(), color: null, warnaSalah: null }
    const kiri = teks.slice(0, i).trim()
    const kanan = teks.slice(i + 1).trim()
    if (!kanan) return { teks: kiri, color: null, warnaSalah: null }
    const cek = parseWarna(kanan)
    if (cek.ok) return { teks: kiri, color: cek.hex, warnaSalah: null }
    return { teks: kiri, color: null, warnaSalah: cek.alasan }
}

/**
 * Render PNG status 1080x1920: teks di tengah, background warna.
 * Dipanggil DI PROSES ANAK (canvas) biar RSS bot aman.
 * @param {string} teks
 * @param {string} hex
 * @returns {Promise<Buffer>} png
 */
export async function renderStatusTeks(teks, hex = '#ff0000') {
    const { createCanvas, GlobalFonts } = await import('@napi-rs/canvas')
    const { existsSync } = await import('node:fs')
    const { join } = await import('node:path')
    const font = join(process.cwd(), 'assets', 'fonts', 'Roboto-Regular.ttf')
    if (existsSync(font)) GlobalFonts.registerFromPath(font, 'SwRoboto')

    const W = 1080, H = 1920
    const canvas = createCanvas(W, H)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = hex
    ctx.fillRect(0, 0, W, H)
    const warna = teksKontras(hex)
    const pad = 110
    const isi = unescapeNewline(teks)

    // cari ukuran font terbesar yang muat (36..96)
    let ukuran = 96
    for (; ukuran > 36; ukuran -= 4) {
        ctx.font = `${ukuran}px SwRoboto, sans-serif`
        const baris = bungkus(ctx, isi, W - pad * 2)
        if (baris.length * ukuran * 1.35 <= H - pad * 2) break
    }
    ctx.font = `${ukuran}px SwRoboto, sans-serif`
    ctx.fillStyle = warna
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const baris = bungkus(ctx, isi, W - pad * 2)
    const tinggi = baris.length * ukuran * 1.35
    let y = (H - tinggi) / 2 + (ukuran * 1.35) / 2
    for (const b of baris) {
        ctx.fillText(b, W / 2, y)
        y += ukuran * 1.35
    }
    return canvas.toBuffer('image/png')
}

/** bungkus teks per baris sesuai lebar */
function bungkus(ctx, teks, maxWidth) {
    const hasil = []
    for (const paragraf of String(teks).split('\n')) {
        const kata = paragraf.split(/\s+/).filter(Boolean)
        if (!kata.length) { hasil.push(''); continue }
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

export default { parseWarna, teksKontras, pisahTeksWarna, renderStatusTeks }
