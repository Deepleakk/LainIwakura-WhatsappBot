import { writeFile, mkdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import axios from 'axios'
import { downloadMediaBuffer } from './mediafetch.js'
import { logWarn } from "./log.js"

// @napi-rs/canvas: lazy-loaded saat pertama kali dibutuhkan (berat 47MB RSS)
let _canvasLib = null
async function getCanvasLib() {
  if (!_canvasLib) _canvasLib = await import('@napi-rs/canvas')
  return _canvasLib
}
// Re-export helpers yang dipakai makerengines — tetap async
export async function createCanvas(...args) { const { createCanvas: fn } = await getCanvasLib(); return fn(...args) }
export async function loadImage(...args) { const { loadImage: fn } = await getCanvasLib(); return fn(...args) }
export const GlobalFonts = new Proxy({}, {
  get: (_, key) => async (...args) => { const { GlobalFonts: GF } = await getCanvasLib(); return GF[key](...args) }
})

// ─── Direktori cache aset (font, background, emoji map) untuk semua plugin maker ──
export const MAKER_ASSETS_DIR = join(process.cwd(), 'assets', 'maker')
export const MAKER_TMP_DIR = join(process.cwd(), 'tmp')

const APPLE_EMOJI_JSON_URL = 'https://media.githubusercontent.com/media/Ditzzx-vibecoder/entahlah/main/emoji-apple.json'
const APPLE_EMOJI_JSON_LOCAL = join(MAKER_ASSETS_DIR, 'fonts', 'emoji-apple-image.json')

let appleEmojiMapCache = null

async function ensureDir(dir) {
  await mkdir(dir, { recursive: true })
}

/**
 * Download file (kalau belum ada di cache lokal) lalu return path lokalnya.
 */
export async function downloadCached(url, destPath) {
  await ensureDir(join(destPath, '..'))
  if (!existsSync(destPath)) {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      maxRedirects: 5,
      timeout: 20000
    })
    await writeFile(destPath, Buffer.from(res.data))
  }
  return destPath
}

/**
 * Download & register font (kalau belum) ke @napi-rs/canvas GlobalFonts.
 */
export async function ensureFont(url, destPath, family) {
  await downloadCached(url, destPath)
  try {
    GlobalFonts.registerFromPath(destPath, family)
  } catch (err) {
    logWarn(`⚠️ [maker] Gagal register font ${family}: ${err.message}`)
  }
}

/**
 * Download & cache JSON mapping emoji Apple (base64 PNG per-emoji), dipakai
 * bareng oleh semua plugin maker yang butuh render emoji gaya iOS.
 */
export async function ensureAppleEmojiMap() {
  if (appleEmojiMapCache) return appleEmojiMapCache
  await ensureDir(join(APPLE_EMOJI_JSON_LOCAL, '..'))
  if (!existsSync(APPLE_EMOJI_JSON_LOCAL)) {
    const res = await axios.get(APPLE_EMOJI_JSON_URL, { responseType: 'arraybuffer', timeout: 20000 })
    await writeFile(APPLE_EMOJI_JSON_LOCAL, Buffer.from(res.data))
  }
  const raw = await readFile(APPLE_EMOJI_JSON_LOCAL, 'utf-8')
  appleEmojiMapCache = JSON.parse(raw)
  return appleEmojiMapCache
}

const EMOJI_DETECTOR = /(\p{Emoji_Presentation}|\p{Extended_Pictographic})/u

function emojiToUnicode(emoji) {
  return [...emoji].map(c => c.codePointAt(0).toString(16).padStart(4, '0')).join('-')
}

function parseTextAndEmojis(textStr) {
  const tokens = []
  const chars = [...textStr]
  let currentText = ''

  for (let i = 0; i < chars.length; i++) {
    if (EMOJI_DETECTOR.test(chars[i])) {
      if (currentText) {
        tokens.push({ type: 'text', value: currentText })
        currentText = ''
      }
      let emojiVal = chars[i]
      if (chars[i + 1] === '\uFE0F') {
        emojiVal += chars[i + 1]
        i++
      }
      tokens.push({ type: 'emoji', value: emojiVal })
    } else {
      currentText += chars[i]
    }
  }
  if (currentText) tokens.push({ type: 'text', value: currentText })
  return tokens
}

/**
 * Bikin "engine" gambar teks+emoji (gaya emoji Apple) yang reusable dipakai
 * berulang dalam satu render tanpa perlu download ulang tiap panggilan.
 */
export function createEmojiTextEngine(appleEmojiMap) {
  const emojiCache = new Map()

  async function getEmojiImage(emoji) {
    if (emojiCache.has(emoji)) return emojiCache.get(emoji)
    const base = emojiToUnicode(emoji)
    const variants = [
      base,
      base.replace(/-fe0f/gi, ''),
      `${base.replace(/-fe0f/gi, '')}-fe0f`,
      base.toUpperCase(),
      base.replace(/-fe0f/gi, '').toUpperCase(),
      base.replace(/-fe0f/gi, '').toUpperCase() + '-FE0F'
    ]
    let b64 = null
    for (const v of variants) {
      if (appleEmojiMap[v]) { b64 = appleEmojiMap[v]; break }
    }
    if (!b64) return null
    const img = await loadImage(Buffer.from(b64, 'base64'))
    emojiCache.set(emoji, img)
    return img
  }

  function measureTextCustom(ctx, tokens, fontSize) {
    let total = 0
    for (const token of tokens) {
      total += token.type === 'emoji' ? fontSize * 1.05 : ctx.measureText(token.value).width
    }
    return total
  }

  /**
   * Render teks (dengan emoji) rata-tengah di sekitar `centerX`, textBaseline 'top'.
   */
  async function drawTextWithEmojisCenter(ctx, centerX, textStr, yPos, fontSize, fontString) {
    ctx.font = fontString
    ctx.textBaseline = 'top'
    const tokens = parseTextAndEmojis(textStr)
    const totalWidth = measureTextCustom(ctx, tokens, fontSize)
    let currentX = centerX - totalWidth / 2

    for (const token of tokens) {
      if (token.type === 'emoji') {
        const emojiSize = fontSize * 1.05
        const img = await getEmojiImage(token.value)
        if (img) {
          ctx.drawImage(img, currentX, yPos + (fontSize - emojiSize) / 2, emojiSize, emojiSize)
        } else {
          ctx.fillText(token.value, currentX, yPos)
        }
        currentX += emojiSize
      } else {
        ctx.fillText(token.value, currentX, yPos)
        currentX += ctx.measureText(token.value).width
      }
    }
  }

  /**
   * Render teks (dengan emoji) rata-kiri mulai dari (x, y), textBaseline mengikuti ctx saat dipanggil.
   */
  async function drawTextWithEmojis(ctx, text, x, y, fontSize) {
    const tokens = parseTextAndEmojis(text)
    let currentX = x
    for (const token of tokens) {
      if (token.type === 'emoji') {
        const emojiSize = fontSize * 1.05
        const img = await getEmojiImage(token.value)
        if (img) {
          ctx.drawImage(img, currentX, y - emojiSize / 2, emojiSize, emojiSize)
        } else {
          ctx.fillText(token.value, currentX, y)
        }
        currentX += emojiSize
      } else {
        ctx.fillText(token.value, currentX, y)
        currentX += ctx.measureText(token.value).width
      }
    }
  }

  function measureLine(ctx, text, fontSize) {
    return measureTextCustom(ctx, parseTextAndEmojis(text), fontSize)
  }

  function wrapText(ctx, text, maxWidth, fontSize, fontString) {
    ctx.font = fontString
    const words = text.split(' ')
    const lines = []
    let cur = ''
    for (let i = 0; i < words.length; i++) {
      const word = words[i]
      const test = cur ? `${cur} ${word}` : word
      if (measureLine(ctx, test, fontSize) > maxWidth && cur) {
        lines.push(cur)
        cur = word
      } else {
        cur = test
      }
    }
    if (cur) lines.push(cur)
    return lines
  }

  return { getEmojiImage, measureTextCustom, measureLine, drawTextWithEmojis, drawTextWithEmojisCenter, wrapText }
}

// ─── Ambil buffer gambar dari pesan yang di-reply atau dikirim langsung ─────────
async function streamToBuffer(stream) {
  const chunks = []
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

/**
 * Ambil buffer gambar dari quoted message atau pesan langsung (kalau ada caption).
 * Return null kalau tidak ada gambar sama sekali.
 */
// PATCH 9.5-fix-2: butuh client (download resmi sesi + retry reupload)
// — dulu pakai downloadMediaMessage standalone → CDN 404 nyerang 13 plugin maker
export async function getQuotedOrDirectImage(client, event) {
  const quotedRaw = event.message?.extendedTextMessage?.contextInfo?.quotedMessage
  const directImage = event.message?.imageMessage
  const quotedImage = quotedRaw?.imageMessage

  const imageTarget = directImage
    ? { imageMessage: directImage }
    : quotedImage
    ? { imageMessage: quotedImage }
    : null

  if (!imageTarget) return null

  return downloadMediaBuffer(client, imageTarget, event)
}

/**
 * Bikin lingkaran rounded-rect generik (dipakai berulang di banyak template).
 */
export function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

