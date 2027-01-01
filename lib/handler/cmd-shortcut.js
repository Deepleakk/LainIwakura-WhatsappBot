import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const FILE_STICKER_CMD = join(process.cwd(), 'database/stickercmd.json')
const FILE_REACT_CMD = join(process.cwd(), 'database/reactcmd.json')

function bacaJson(file, fallback) {
    try {
        if (!existsSync(file)) return fallback
        const parsed = JSON.parse(readFileSync(file, 'utf8'))
        return parsed && typeof parsed === 'object' ? parsed : fallback
    } catch {
        return fallback
    }
}

function tulisJson(file, data) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(data, null, 2))
}

export function kunciSticker(stikerMsg) {
    if (!stikerMsg || typeof stikerMsg !== 'object') return ''
    const sha = stikerMsg.fileSha256
    if (sha instanceof Uint8Array || Buffer.isBuffer(sha)) {
        return Buffer.from(sha).toString('base64')
    }
    if (typeof sha === 'string' && sha) return sha
    if (sha?.type === 'Buffer' && Array.isArray(sha.data)) {
        return Buffer.from(sha.data).toString('base64')
    }
    return ''
}

export function daftarStickerCmd() {
    return bacaJson(FILE_STICKER_CMD, {})
}

export function simpanStickerCmd(sha, cmdText) {
    const map = daftarStickerCmd()
    map[sha] = String(cmdText ?? '').trim()
    tulisJson(FILE_STICKER_CMD, map)
    return map
}

export function hapusStickerCmd(sha) {
    const map = daftarStickerCmd()
    if (!(sha in map)) return false
    delete map[sha]
    tulisJson(FILE_STICKER_CMD, map)
    return true
}

export function cariStickerCmd(msg) {
    const m = msg?.message ?? msg?.rawMessage ?? {}
    const st = m.stickerMessage ?? m.audioStickerMessage?.message?.stickerMessage ?? m.lottieStickerMessage?.message?.stickerMessage
    const sha = kunciSticker(st)
    if (!sha) return ''
    return daftarStickerCmd()[sha] ?? ''
}

export function daftarReactCmd() {
    return bacaJson(FILE_REACT_CMD, {})
}

export function simpanReactCmd(emoji, cmdText) {
    const map = daftarReactCmd()
    map[String(emoji ?? '').trim()] = String(cmdText ?? '').trim()
    tulisJson(FILE_REACT_CMD, map)
    return map
}

export function hapusReactCmd(emoji) {
    const map = daftarReactCmd()
    const key = String(emoji ?? '').trim()
    if (!(key in map)) return false
    delete map[key]
    tulisJson(FILE_REACT_CMD, map)
    return true
}

export function cariReactCmd(emoji) {
    const key = String(emoji ?? '').trim()
    if (!key) return ''
    return daftarReactCmd()[key] ?? ''
}
