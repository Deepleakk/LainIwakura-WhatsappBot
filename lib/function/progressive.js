/**
 * progressive.js — JPEG progressive + `scansSidecar` / `scanLengths` ala WA.
 *
 * Kenapa ada: foto progressive JPEG yang dikirim server WA punya daftar
 * `scanLengths` + `scansSidecar` (10 byte HMAC per chunk scan yang sudah
 * disejajarkan ke blok AES 16 byte). Tanpa itu klien penerima tidak bisa
 * menampilkan preview buram (progressive) sebelum media diunduh — muncul abu-abu.
 *
 * Isi modul (murni JS, tanpa dependensi native):
 *  - `parseProgressiveJpeg(buf)` — state machine parser batas scan JPEG
 *    progressive (port dari Baileys `createScansSidecar`), validasi frame/scan
 *    header + butuh minimal 3 scan (WA menolak < 3 scan).
 *  - `alignScanLengthsToAesBlocks(scanLengths, totalEncrypted)` — sejajarkan
 *    panjang tiap scan ke kelipatan blok AES-CBC 16 byte.
 *  - `deriveMediaKeys(mediaKey)` — HKDF-SHA256 info `WhatsApp Image Keys`,
 *    80 byte → iv(16) | encKey(32) | macKey(32).
 *  - `validasiProgressiveJpeg(buf)` — parser + cek alignment cepat SEBELUM
 *    upload (supaya tidak pernah mengunggah JPEG progressive yang sidecar-nya
 *    bakal ditolak).
 *  - `hitungScansSidecar(plaintext, mediaKey)` — enkripsi AES-256-CBC + HMAC
 *    (sama dengan WaMediaCrypto zapo), lalu hitung sidecar per chunk.
 */
import { createCipheriv, createHmac, hkdfSync } from 'node:crypto'

const AES_BLOCK_SIZE = 16
const SIDECAR_ENTRY_LENGTH = 10
const MIN_PROGRESSIVE_SCANS = 3
const INFO_IMAGE_KEYS = Buffer.from('WhatsApp Image Keys', 'utf8')

const keBuffer = (v) => {
    if (Buffer.isBuffer(v)) return v
    if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength)
    if (v instanceof ArrayBuffer) return Buffer.from(v)
    if (typeof v === 'string') return Buffer.from(v, 'utf8')
    return null
}

/**
 * Sejajarkan panjang scan (plaintext) ke batas blok AES 16 byte pada ukuran
 * file terenkripsi. Port langsung `alignScanLengthsToAesBlocks` Baileys.
 *
 * @param {number[]} scanLengths
 * @param {number} totalEncryptedBytes
 * @returns {number[]}
 */
export function alignScanLengthsToAesBlocks(scanLengths, totalEncryptedBytes) {
    const aligned = []
    let plainSum = 0
    let alignedSum = 0
    let prevAlignedSum = 0

    for (let i = 0; i < scanLengths.length; i++) {
        plainSum += scanLengths[i]
        if (i === scanLengths.length - 1 && totalEncryptedBytes > 0) {
            if (plainSum > alignedSum) {
                aligned.push(totalEncryptedBytes - alignedSum)
            } else {
                aligned.pop()
                aligned.push(totalEncryptedBytes - prevAlignedSum)
            }
            break
        }

        if (plainSum > alignedSum) {
            const chunkLen = Math.ceil((plainSum - alignedSum) / AES_BLOCK_SIZE) * AES_BLOCK_SIZE
            prevAlignedSum = alignedSum
            aligned.push(chunkLen)
            alignedSum += chunkLen
        }
    }

    return aligned
}

const isProgressiveSof = (marker) =>
    marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce

const isNonProgressiveSof = (marker) =>
    marker === 0xc0 ||
    marker === 0xc1 ||
    marker === 0xc3 ||
    marker === 0xc5 ||
    marker === 0xc7 ||
    marker === 0xc8 ||
    marker === 0xc9 ||
    marker === 0xcb ||
    marker === 0xcd ||
    marker === 0xcf

/**
 * Parse JPEG progressive: validasi header frame/scan + hitung batas scan.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} input
 * @returns {{scanLengths:number[], width:number, height:number}|null}
 */
export function parseProgressiveJpeg(input) {
    const buff = keBuffer(input)
    if (!buff || buff.length < 4) return null

    let valid = true
    let state = 'start' // 'start' | 'entropy' | 'marker' | 'sizeHi' | 'sizeLo' | 'skip'
    let pos = 0
    let skip = 0
    let sizeHi = 0
    let segmentMarker = 0
    let segmentLength = 0
    let header = Buffer.alloc(0)
    let headerNeeded = 0
    let frameSeen = false
    let progressive = false
    let frameWidth = 0
    let frameHeight = 0
    let frameComponentIds = []
    const coefficientLevels = new Map()
    let markerStart = 0
    let entropyBytes = 0
    let inScan = false
    let ended = false
    let prevOffset = 0
    let pendingBoundary
    const scanLengths = []

    const fail = () => {
        valid = false
        pendingBoundary = undefined
    }

    const recordBoundary = (offset) => {
        if (offset <= prevOffset) {
            fail()
            return
        }
        scanLengths.push(offset - prevOffset)
        prevOffset = offset
    }

    const validateFrameHeader = () => {
        const components = header[5]
        if (
            components < 1 ||
            components > 4 ||
            segmentLength !== 8 + components * 3 ||
            (header[0] !== 8 && header[0] !== 12) ||
            header.readUInt16BE(1) === 0 ||
            header.readUInt16BE(3) === 0
        ) {
            return false
        }

        const ids = []
        for (let i = 0; i < components; i++) {
            const id = header[6 + i * 3]
            const sampling = header[7 + i * 3]
            const h = sampling >> 4
            const v = sampling & 0x0f
            const quantTable = header[8 + i * 3]
            if (h < 1 || h > 4 || v < 1 || v > 4 || quantTable > 3 || ids.includes(id)) {
                return false
            }
            ids.push(id)
        }

        frameWidth = header.readUInt16BE(3)
        frameHeight = header.readUInt16BE(1)
        frameComponentIds = ids
        for (const id of ids) coefficientLevels.set(id, new Array(64))
        return true
    }

    const validateScanHeader = () => {
        const components = header[0]
        if (components < 1 || components > frameComponentIds.length || segmentLength !== 6 + components * 2) {
            return false
        }

        const ss = header[header.length - 3]
        const se = header[header.length - 2]
        const approx = header[header.length - 1]
        const ah = approx >> 4
        const al = approx & 0x0f
        if (ss > se || se > 63 || (ss === 0 ? se !== 0 : components !== 1) || al > 13 || (ah !== 0 && al !== ah - 1)) {
            return false
        }

        const ids = []
        for (let i = 0; i < components; i++) {
            const id = header[1 + i * 2]
            const tables = header[2 + i * 2]
            if (!frameComponentIds.includes(id) || ids.includes(id) || tables >> 4 > 3 || (tables & 0x0f) > 3) {
                return false
            }
            ids.push(id)
        }

        // ITU-T T.81 G.1.1.1.1: DC scan tiap komponen mendahului scan AC-nya,
        // dan refinement scan (Ah > 0) butuh band sudah di bit position Ah.
        if (ss !== 0 && coefficientLevels.get(ids[0])[0] === undefined) {
            return false
        }

        for (const id of ids) {
            const levels = coefficientLevels.get(id)
            for (let k = ss; k <= se; k++) {
                if (ah === 0 ? levels[k] !== undefined : levels[k] !== ah) {
                    return false
                }
            }
        }

        for (const id of ids) {
            const levels = coefficientLevels.get(id)
            for (let k = ss; k <= se; k++) levels[k] = al
        }

        return true
    }

    const consumeHeaderBytes = (buf, index, taken) => {
        if (header.length >= headerNeeded) return true
        const headerTaken = Math.min(headerNeeded - header.length, taken)
        header = Buffer.concat([header, buf.subarray(index, index + headerTaken)])
        if (header.length < headerNeeded) return true
        const ok = segmentMarker === 0xda ? validateScanHeader() : validateFrameHeader()
        if (!ok) {
            fail()
            return false
        }
        return true
    }

    const handleMarker = (byte) => {
        if (byte === 0xff) return

        if (byte === 0x00 || byte === 0x01 || (byte >= 0xd0 && byte <= 0xd7)) {
            if (byte !== 0x01 && !inScan) {
                fail()
                return
            }
            if (inScan) entropyBytes += pos - markerStart
            state = 'entropy'
            return
        }

        if (byte === 0xd9) {
            if (inScan && entropyBytes === 0) {
                fail()
                return
            }
            if (inScan) {
                inScan = false
                recordBoundary(pos - 2)
            } else if (pendingBoundary !== undefined) {
                pendingBoundary = undefined
                recordBoundary(pos - 2)
            }
            ended = true
            state = 'entropy'
            return
        }

        if (byte === 0xd8 || byte < 0xc0 || isNonProgressiveSof(byte)) {
            fail()
            return
        }

        if (isProgressiveSof(byte)) {
            if (frameSeen) {
                fail()
                return
            }
            frameSeen = true
            progressive = true
        }

        if (inScan) {
            if (entropyBytes === 0) {
                fail()
                return
            }
            inScan = false
            if (byte === 0xda) {
                recordBoundary(markerStart)
            } else {
                pendingBoundary = markerStart
            }
        } else if (byte === 0xda && pendingBoundary !== undefined) {
            recordBoundary(pendingBoundary)
            pendingBoundary = undefined
        }

        if (!valid) return

        if (byte === 0xda) {
            if (!frameSeen) {
                fail()
                return
            }
            inScan = true
            entropyBytes = 0
        }

        segmentMarker = byte
        state = 'sizeHi'
    }

    try {
        let index = 0
        while (valid && index < buff.length) {
            if (ended) {
                fail()
                return null
            }

            if (state === 'skip') {
                const taken = Math.min(skip, buff.length - index)
                if (!consumeHeaderBytes(buff, index, taken)) return null
                skip -= taken
                index += taken
                pos += taken
                if (skip === 0) state = 'entropy'
                continue
            }

            if (state === 'entropy') {
                const found = buff.indexOf(0xff, index)
                if (!inScan && found !== index) {
                    fail()
                    return null
                }
                if (found === -1) {
                    entropyBytes += buff.length - index
                    pos += buff.length - index
                    return null
                }
                if (inScan) entropyBytes += found - index
                markerStart = pos + found - index
                pos += found - index + 1
                index = found + 1
                state = 'marker'
                continue
            }

            const byte = buff[index]
            index += 1
            pos += 1

            if (state === 'start') {
                if ((pos === 1 && byte !== 0xff) || (pos === 2 && byte !== 0xd8)) {
                    fail()
                    return null
                }
                if (pos === 2) state = 'entropy'
                continue
            }

            if (state === 'marker') {
                handleMarker(byte)
                continue
            }

            if (state === 'sizeHi') {
                sizeHi = byte
                state = 'sizeLo'
                continue
            }

            segmentLength = (sizeHi << 8) | byte
            const isFrame = isProgressiveSof(segmentMarker)
            const isScan = segmentMarker === 0xda
            if (
                segmentLength < 2 ||
                (isFrame && (segmentLength < 11 || segmentLength > 20 || (segmentLength - 8) % 3 !== 0)) ||
                (isScan && (segmentLength < 8 || segmentLength > 14 || segmentLength % 2 !== 0)) ||
                ((segmentMarker === 0xdc || segmentMarker === 0xdd) && segmentLength !== 4) ||
                (segmentMarker === 0xdf && segmentLength !== 3)
            ) {
                fail()
                return null
            }

            header = Buffer.alloc(0)
            headerNeeded = isFrame || isScan ? segmentLength - 2 : 0
            skip = segmentLength - 2
            state = skip > 0 ? 'skip' : 'entropy'
        }
    } catch {
        return null
    }

    if (!valid || !progressive || !ended || pos !== buff.length || scanLengths.length < MIN_PROGRESSIVE_SCANS) {
        return null
    }

    return { scanLengths, width: frameWidth, height: frameHeight }
}

/**
 * Validasi progressive JPEG + alignment sidecar tanpa perlu mediaKey.
 * Dipakai sebelum upload supaya bytes yang diunggah pasti bisa dihitung
 * sidecar-nya (tidak ada JPEG progressive "setengah jalan").
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} input
 * @returns {{scanLengths:number[], width:number, height:number}|null}
 */
export function validasiProgressiveJpeg(input) {
    const buff = keBuffer(input)
    if (!buff) return null
    const info = parseProgressiveJpeg(buff)
    if (!info) return null
    const totalEncrypted = buff.length + (AES_BLOCK_SIZE - (buff.length % AES_BLOCK_SIZE)) + SIDECAR_ENTRY_LENGTH
    const aligned = alignScanLengthsToAesBlocks(info.scanLengths, totalEncrypted)
    if (aligned.length !== info.scanLengths.length) return null
    return info
}

/**
 * Turunkan kunci media WA (HKDF-SHA256, info `WhatsApp Image Keys`, 80 byte).
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} mediaKey 32 byte
 * @returns {{iv:Buffer, encKey:Buffer, macKey:Buffer}}
 */
export function deriveMediaKeys(mediaKey) {
    const key = keBuffer(mediaKey)
    if (!key || key.length !== 32) throw new Error(`mediaKey harus 32 byte, dapat ${key?.length ?? 0}`)
    const expanded = Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), INFO_IMAGE_KEYS, 80))
    return {
        iv: expanded.subarray(0, 16),
        encKey: expanded.subarray(16, 48),
        macKey: expanded.subarray(48, 80),
    }
}

/**
 * Hitung `scanLengths` + `scansSidecar` untuk JPEG progressive.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} plaintext buffer JPEG progressive
 * @param {Buffer|Uint8Array|ArrayBuffer} mediaKey 32 byte (hasil upload)
 * @returns {{scanLengths:number[], scansSidecar:Buffer, width:number, height:number}|null}
 */
export function hitungScansSidecar(plaintext, mediaKey) {
    const buff = keBuffer(plaintext)
    if (!buff?.length) return null
    const info = validasiProgressiveJpeg(buff)
    if (!info) return null

    const keys = deriveMediaKeys(mediaKey)
    const cipher = createCipheriv('aes-256-cbc', keys.encKey, keys.iv)
    const ciphertext = Buffer.concat([cipher.update(buff), cipher.final()])
    const mac = createHmac('sha256', keys.macKey).update(keys.iv).update(ciphertext).digest().subarray(0, SIDECAR_ENTRY_LENGTH)
    const encrypted = Buffer.concat([ciphertext, mac])
    const aligned = alignScanLengthsToAesBlocks(info.scanLengths, encrypted.length)
    if (aligned.length !== info.scanLengths.length) return null

    const entries = []
    let offset = 0
    let prevBlock = keys.iv
    for (const len of aligned) {
        const chunk = encrypted.subarray(offset, offset + len)
        if (chunk.length !== len || len <= 0) return null
        const hmac = createHmac('sha256', keys.macKey).update(prevBlock).update(chunk).digest().subarray(0, SIDECAR_ENTRY_LENGTH)
        entries.push(hmac)
        prevBlock = chunk.subarray(chunk.length - AES_BLOCK_SIZE)
        offset += len
    }
    if (offset !== encrypted.length || entries.length !== info.scanLengths.length) return null

    return {
        scanLengths: info.scanLengths,
        scansSidecar: Buffer.concat(entries),
        width: info.width,
        height: info.height,
    }
}

export default {
    parseProgressiveJpeg,
    alignScanLengthsToAesBlocks,
    validasiProgressiveJpeg,
    deriveMediaKeys,
    hitungScansSidecar,
}
