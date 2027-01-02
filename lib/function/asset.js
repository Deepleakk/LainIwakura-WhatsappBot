/**
 * asset.js — SEMUA baca aset lewat config.json (blok `path`), bukan hardcode.
 *
 * Kenapa: owner mau bisa ganti-ganti file aset (foto landscape, audio menu,
 * video gif, stiker, gambar shuffle) tanpa nyentuh kode. Mappingnya ada di
 * `config.json` → `path`, mis.:
 *
 *   "path": {
 *     "landscape1": "assets/image/LainLandscape1.jpg",
 *     "audio": "assets/audio/Lain.mp3",
 *     "shuffle1": "assets/image/Shuffle/LainS1.jpg"
 *   }
 *
 * Kalau sebuah key hilang dari config (config jadibot lama, dsb) → jatuh ke
 * ASET_DEFAULT di bawah, jadi baca aset tetap jalan walau `path` kosong.
 *
 * Dipakai: menu, allmenu, ping, rss, linkgc, blacklistgc, listgroup, setmenu,
 * myinstant, playrich, ytsearch, getpp, reactsticker, catetype, replytype,
 * level, levelup, dispatch, menu-native + command `replaceassets`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getConfig } from '../handler/session-config.js'

/** Fallback kalau config.json nggak punya blok `path` (nama file = hasil rename terakhir). */
export const ASET_DEFAULT = Object.freeze({
    landscape1: 'assets/image/LainLandscape1.jpg',
    landscape2: 'assets/image/LainLandscape2.jpg',
    landscape3: 'assets/image/LainLandscape3.jpg',
    sticker: 'assets/image/sticker.png',
    success: 'assets/video/Success.mp4',
    process: 'assets/video/Process.mp4',
    audio: 'assets/audio/Lain.mp3',
    video: 'assets/video/lain.mp4',
    shuffle1: 'assets/image/Shuffle/LainS1.jpg',
    shuffle2: 'assets/image/Shuffle/LainS2.jpg',
    shuffle3: 'assets/image/Shuffle/LainS3.jpg',
    shuffle4: 'assets/image/Shuffle/LainS4.jpg',
    shuffle5: 'assets/image/Shuffle/LainS5.jpg'
})

/** Key aset yang bisa di-replace lewat `.replaceassets` / `.set*asset`. */
export const DAFTAR_ASET = Object.freeze(Object.keys(ASET_DEFAULT))

/** Nama yang enak ditampilin ke chat. */
export const LABEL_ASET = Object.freeze({
    landscape1: 'Landscape 1',
    landscape2: 'Landscape 2',
    landscape3: 'Landscape 3',
    sticker: 'Stiker',
    success: 'Success (Stiker React)',
    process: 'Process (Stiker React)',
    audio: 'Audio',
    video: 'Video',
    shuffle1: 'Shuffle 1',
    shuffle2: 'Shuffle 2',
    shuffle3: 'Shuffle 3',
    shuffle4: 'Shuffle 4',
    shuffle5: 'Shuffle 5'
})

/**
 * Path aset dari config.json (`path.<key>`), fallback ke ASET_DEFAULT.
 * @param {string} key mis. 'landscape1' | 'audio' | 'video' | 'sticker' | 'shuffle3'
 * @returns {string} path relatif ke root bot ('' kalau key nggak dikenal)
 */
export function pathAset(key) {
    const k = String(key ?? '').trim()
    let cfg = null
    try { cfg = getConfig() } catch { cfg = null }
    const dariConfig = cfg?.path && typeof cfg.path === 'object' ? cfg.path[k] : null
    const v = typeof dariConfig === 'string' ? dariConfig.trim() : ''
    return v || ASET_DEFAULT[k] || ''
}

/** Label enak buat ditulis di chat. */
export function labelAset(key) {
    return LABEL_ASET[key] || String(key ?? '')
}

/** Key yang path-nya ada isinya di disk. */
export function adaAset(key) {
    const p = pathAset(key)
    return !!p && existsSync(p)
}

/** Baca buffer aset (lempar Error kalau path-nya nggak ada / file hilang). */
export async function bacaAset(key) {
    const p = pathAset(key)
    if (!p) throw new Error(`aset "${key}" nggak ada di config.path`)
    return readFileSync(p)
}

/** Baca aset tanpa lempar error → null. */
export function bacaAsetAman(key) {
    try {
        const p = pathAset(key)
        return p && existsSync(p) ? readFileSync(p) : null
    } catch { return null }
}

/** Tulis buffer ke path aset (buat `.set*asset` / `.replaceassets`). */
export function tulisAset(key, buffer) {
    const p = pathAset(key)
    if (!p) throw new Error(`aset "${key}" nggak ada di config.path`)
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? [])
    if (!buf.length) throw new Error('buffer kosong — medianya gagal diunduh')
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, buf)
    return p
}

/** Folder gambar shuffle — ikut path `shuffle1` biar ikut config juga. */
export function dirShuffle() {
    const p = pathAset('shuffle1')
    return p ? dirname(p) : 'assets/image/Shuffle'
}

/** Daftar file gambar shuffle (sorted) — hasil readFolder, bukan hardcode. */
export function daftarShuffle() {
    try {
        const dir = dirShuffle()
        if (!existsSync(dir)) return []
        return readdirSync(dir)
            .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
            .sort()
            .map((f) => join(dir, f))
    } catch { return [] }
}

/**
 * Ambil SEMUA jalur aset yang dipakai bot (buat `.replaceassets` nampilin
 * status) — `[{ key, label, path, ada }]`.
 */
export function daftarStatusAset() {
    return DAFTAR_ASET.map((key) => ({
        key,
        label: labelAset(key),
        path: pathAset(key),
        ada: adaAset(key)
    }))
}

export default {
    ASET_DEFAULT, DAFTAR_ASET, LABEL_ASET,
    pathAset, labelAset, adaAset, bacaAset, bacaAsetAman, tulisAset,
    dirShuffle, daftarShuffle, daftarStatusAset
}
