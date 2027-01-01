/**
 * cmdmeta.js — inti `;;cmdset*`: ngedit `const meta = { … }` di file command.
 *
 * Semua command `cmdset*` pakai ini biar cuma ada SATU penulis meta (dulu
 * `command.js` sendirian; sekarang dipecah per-setting atas permintaan owner).
 * Perubahannya ditulis ke SOURCE CODE, jadi survive reload/restart tanpa file
 * state tambahan.
 *
 * Bisa nulis:
 *   • boolean & angka  → `patchMetaField(src, 'Premium', true)`
 *   • array string     → `patchMetaArray(src, 'Category', ['owner','tools'])`
 */
import { readFileSync } from 'node:fs'

export const FIELD_BOOL = ['Active', 'Admin', 'Owner', 'Premium', 'onlyGroup', 'onlyPrivate']

/** Mapping nama command → aksi. `khusus` dipakai yang butuh lebih dari 1 field. */
export const PETA_CMDSET = {
    cmdsetpremium: { field: 'Premium', jenis: 'bool' },
    cmdsetowner: { field: 'Owner', jenis: 'bool' },
    cmdsetadmin: { field: 'Admin', jenis: 'bool' },
    cmdsetactive: { field: 'Active', jenis: 'bool' },
    cmdsetonlygroup: { field: 'onlyGroup', jenis: 'bool' },
    cmdsetonlyprivate: { field: 'onlyPrivate', jenis: 'bool' },
    cmdsettoken: { field: 'Token', jenis: 'angka' },
    cmdsetcategory: { field: 'Category', jenis: 'array' },
    // "member" = akses paling umum: owner/admin/premium dimatikan sekaligus
    cmdsetmember: { khusus: [['Owner', false], ['Admin', false], ['Premium', false]] }
}

/** Cari blok `const data = { … }` atau `const meta = { … }` (brace-matching) → { start, end }. */
export function findMetaBlock(src) {
    const m = /const\s+(?:data|meta)\s*=\s*\{/.exec(src)
    if (!m) return null
    const open = src.indexOf('{', m.index)
    let depth = 0
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++
        else if (src[i] === '}') {
            depth--
            if (depth === 0) return { start: m.index, end: i + 1 }
        }
    }
    return null
}

/** Ganti 1 field boolean/angka di dalam blok data/meta. */
export function patchMetaField(src, field, value) {
    const blk = findMetaBlock(src)
    if (!blk) return { ok: false, reason: 'blok `const data` / `const meta` gak ketemu di file' }
    const block = src.slice(blk.start, blk.end)
    const re = new RegExp(`(\\b${field}\\s*:\\s*)(true|false|\\d+)`)
    if (!re.test(block)) return { ok: false, reason: `field "${field}" gak ada di const data/meta` }
    const patched = block.replace(re, (_, p1) => p1 + value)
    return { ok: true, content: src.slice(0, blk.start) + patched + src.slice(blk.end) }
}

/** Ganti field array string (mis. `Category: ['owner']`) di dalam blok data/meta. */
export function patchMetaArray(src, field, values) {
    const blk = findMetaBlock(src)
    if (!blk) return { ok: false, reason: 'blok `const data` / `const meta` gak ketemu di file' }
    const block = src.slice(blk.start, blk.end)
    const re = new RegExp(`(\\b${field}\\s*:\\s*)\\[[^\\]]*\\]`)
    if (!re.test(block)) return { ok: false, reason: `field array "${field}" gak ada di const data/meta` }
    const isi = values.map((v) => `'${String(v).replace(/'/g, '')}'`).join(', ')
    const patched = block.replace(re, (_, p1) => `${p1}[${isi}]`)
    return { ok: true, content: src.slice(0, blk.start) + patched + src.slice(blk.end) }
}

/** Ambil entri registry + isi file-nya. */
export function ambilCommand(registry, nama) {
    const entry = registry.get(String(nama ?? '').toLowerCase().replace(/\.js$/, ''))
    if (!entry) return { ok: false, reason: `command *${nama}* tidak terdaftar` }
    if (!entry.path) return { ok: false, reason: `path file command *${nama}* gak diketahui` }
    try {
        return { ok: true, entry, src: readFileSync(entry.path, 'utf8') }
    } catch (err) {
        return { ok: false, reason: `gagal baca ${entry.path}: ${err.message}` }
    }
}

/** Terapkan sederet perubahan ke isi file. Balikin { ok, content } atau { ok:false, reason }. */
export function terapkan(src, daftar) {
    let isi = src
    const hasil = []
    for (const { field, value, array } of daftar) {
        const res = array ? patchMetaArray(isi, field, value) : patchMetaField(isi, field, value)
        if (!res.ok) return { ok: false, reason: res.reason }
        isi = res.content
        hasil.push(`${field}=${Array.isArray(value) ? JSON.stringify(value) : value}`)
    }
    return { ok: true, content: isi, ringkas: hasil.join(', ') }
}
