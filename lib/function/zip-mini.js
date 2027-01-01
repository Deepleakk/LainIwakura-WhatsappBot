/**
 * zip-mini.js — ZIP reader/writer MINIMAL (tanpa dependency).
 *
 * Dipakai buat REWRAP sticker pack: download file pack (zip berisi .webp),
 * extract tiap stiker, lalu dibungkus ulang jadi pack baru.
 *
 * Support: method 0 (stored) & 8 (deflate, via zlib.inflateRawSync).
 * Writer: selalu STORE (tanpa kompresi) — cukup buat webp yang udah kompres.
 */
import { inflateRawSync, deflateRawSync } from 'node:zlib'

const SIG_EOCD = 0x06054b50
const SIG_CENTRAL = 0x02014b50
const SIG_LOCAL = 0x04034b50

/** Baca isi ZIP → [{ nama, data }] */
export function bacaZip(buf) {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)

    // cari End Of Central Directory (scan dari belakang, max 64KB komentar)
    let eocd = -1
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
        if (b.readUInt32LE(i) === SIG_EOCD) { eocd = i; break }
    }
    if (eocd < 0) throw new Error('bukan file zip (EOCD nggak ketemu)')

    const jumlah = b.readUInt16LE(eocd + 10)
    let pos = b.readUInt32LE(eocd + 16)
    const hasil = []

    for (let i = 0; i < jumlah; i++) {
        if (b.readUInt32LE(pos) !== SIG_CENTRAL) break
        const method = b.readUInt16LE(pos + 10)
        const compressedSize = b.readUInt32LE(pos + 20)
        const nameLen = b.readUInt16LE(pos + 28)
        const extraLen = b.readUInt16LE(pos + 30)
        const commentLen = b.readUInt16LE(pos + 32)
        const localOffset = b.readUInt32LE(pos + 42)
        const nama = b.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
        pos += 46 + nameLen + extraLen + commentLen

        if (b.readUInt32LE(localOffset) !== SIG_LOCAL) continue
        const lNameLen = b.readUInt16LE(localOffset + 26)
        const lExtraLen = b.readUInt16LE(localOffset + 28)
        const dataStart = localOffset + 30 + lNameLen + lExtraLen
        const raw = b.subarray(dataStart, dataStart + compressedSize)

        let data
        try {
            data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw)
        } catch {
            continue     // entry rusak → lewati
        }
        hasil.push({ nama, data })
    }
    return hasil
}

/** Bikin ZIP baru (STORE) dari [{ nama, data }] */
export function buatZip(entries = []) {
    const bagian = []
    const pusat = []
    let offset = 0

    for (const e of entries) {
        const nama = Buffer.from(String(e.nama ?? 'file'), 'utf8')
        const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? [])
        const crc = crc32(data)

        const lokal = Buffer.alloc(30)
        lokal.writeUInt32LE(SIG_LOCAL, 0)
        lokal.writeUInt16LE(20, 4)          // version needed
        lokal.writeUInt16LE(0, 6)           // flags
        lokal.writeUInt16LE(0, 8)           // method = store
        lokal.writeUInt16LE(0, 10)          // time
        lokal.writeUInt16LE(0, 12)          // date
        lokal.writeUInt32LE(crc, 14)
        lokal.writeUInt32LE(data.length, 18)
        lokal.writeUInt32LE(data.length, 22)
        lokal.writeUInt16LE(nama.length, 26)
        lokal.writeUInt16LE(0, 28)
        bagian.push(lokal, nama, data)

        const c = Buffer.alloc(46)
        c.writeUInt32LE(SIG_CENTRAL, 0)
        c.writeUInt16LE(20, 4)
        c.writeUInt16LE(20, 6)
        c.writeUInt16LE(0, 8)
        c.writeUInt16LE(0, 10)
        c.writeUInt16LE(0, 12)
        c.writeUInt16LE(0, 14)
        c.writeUInt32LE(crc, 16)
        c.writeUInt32LE(data.length, 20)
        c.writeUInt32LE(data.length, 24)
        c.writeUInt16LE(nama.length, 28)
        c.writeUInt16LE(0, 30)
        c.writeUInt16LE(0, 32)
        c.writeUInt16LE(0, 34)
        c.writeUInt16LE(0, 36)
        c.writeUInt32LE(0, 38)
        c.writeUInt32LE(offset, 42)
        pusat.push(c, nama)

        offset += lokal.length + nama.length + data.length
    }

    const isiPusat = Buffer.concat(pusat)
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(SIG_EOCD, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(entries.length, 8)
    eocd.writeUInt16LE(entries.length, 10)
    eocd.writeUInt32LE(isiPusat.length, 12)
    eocd.writeUInt32LE(offset, 16)
    eocd.writeUInt16LE(0, 20)

    return Buffer.concat([...bagian, isiPusat, eocd])
}

/** CRC32 (dibutuhin header zip) */
const TABEL = (() => {
    const t = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
        let c = i
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1
        t[i] = c >>> 0
    }
    return t
})()

export function crc32(buf) {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? [])
    let c = 0xFFFFFFFF
    for (let i = 0; i < b.length; i++) c = TABEL[(c ^ b[i]) & 0xFF] ^ (c >>> 8)
    return (c ^ 0xFFFFFFFF) >>> 0
}

export default { bacaZip, buatZip, crc32 }
