/**
 * pure/canvasfakechat.js — render screenshot fake WhatsApp chat (`.fakechat`).
 *
 * Logika dipindah APA ADANYA dari `commands/canvas/canvasfakechat.js` (dimensi,
 * posisi, font, emoji sama). `@napi-rs/canvas` di-import LAZY di `initCanvas()`,
 * jadi main thread bisa baca modul ini tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.canvasfakechat`) dan
 * `commands/canvas/canvasfakechat.js` (re-export hook tes).
 */
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

// Canvas & font: lazy-loaded saat render pertama
let _canvas_loaded = false
let createCanvas, loadImage, GlobalFonts
async function initCanvas() {
  if (_canvas_loaded) return
  _canvas_loaded = true
  ;({ createCanvas, loadImage, GlobalFonts } = await import('@napi-rs/canvas'))
  const fontsDir = join(process.cwd(), 'assets', 'fonts')
  if (existsSync(join(fontsDir, 'Roboto-Regular.ttf'))) GlobalFonts.registerFromPath(join(fontsDir, 'Roboto-Regular.ttf'), 'Roboto')
  const noto = join(fontsDir, 'NotoColorEmoji.ttf')
  if (existsSync(noto)) { GlobalFonts.registerFromPath(noto, 'NotoEmoji'); __emojiFontOk = true }
  else {
    const { logError } = await import('../../handler/log.js')
    logError('[canvasfakechat] font NotoColorEmoji GAGAL ke-register')
  }
}

// sequence-aware: base+FU/VS16, skin tone, ZWJ (👨‍👩‍👧). \p{Emoji} TETAP wajib
// FE0F — kalau opsional, angka 0-9 (Emoji=Yes) ikut ke-deteksi ✗
const emojiRegex = /(?:\p{Emoji_Presentation}|\p{Emoji}\uFE0F)(?:\p{Emoji_Modifier})?(?:\u200D(?:\p{Emoji_Presentation}|\p{Emoji}\uFE0F)(?:\p{Emoji_Modifier})?)*|\p{RI}\p{RI}/gu

// ─── EMOJI: digambar dari FONT NotoColorEmoji di assets/fonts ───────────────
// Font yang benar = ~10.6MB, tabel CBDT/CBLC (color bitmap). Versi lama kepotong
// (3.3MB) sehingga register gagal & dulu dipaksa fallback PNG JSON
// (assets/maker/fonts/emoji-apple-image.json). Font udah DIGANTI (22 Okt) →
// sekarang SEMUA emoji dirender dari font (permintaan owner), JSON ga dipakai.
const EMOJI_FONT = 'NotoEmoji'

// handle buat fillText: emoji dari font, teks dari Roboto
const fontTeks = (size, bold) => `${bold ? 'bold ' : ''}${size}px Roboto`
const fontEmoji = (size) => `${size}px ${EMOJI_FONT}`   // font bitmap: ga ada bold

// ── FALLBACK KHUSUS: sebagian sequence (contoh 👨‍👩‍👧 family) ada ligature-nya
// di font tapi BITMAP berwarnanya ga ada → skia nggambar kotak abu. Buat segmen
// yg ke-detect begitu, dipakai PNG dari assets/maker/fonts/emoji-apple-image.json
// (fallback terakhir: pecah per-ZWJ lalu digambar dari font).
const EMOJI_JSON = join(process.cwd(), 'assets', 'maker', 'fonts', 'emoji-apple-image.json')
let _emojiMap = null
const emojiMap = () => {
  if (_emojiMap) return _emojiMap
  try { _emojiMap = JSON.parse(readFileSync(EMOJI_JSON, 'utf8')) } catch { _emojiMap = {} }
  return _emojiMap
}
const _emojiKeys = (seg) => {
  const cps = [...String(seg)].map((c) => c.codePointAt(0).toString(16))
  const out = [cps.join('-')]
  const noVar = cps.filter((c) => c !== 'fe0f')
  if (noVar.length !== cps.length && noVar.length) out.push(noVar.join('-'))
  return out
}
const _segPlan = new Map()      // seg → 'font' | 'img' | 'part'
const _segImg = new Map()       // seg → Image|null (khusus plan 'img')

// Deteksi sekali per segmen: font gambar BERWARNA atau nggak?
function rencanaSegmen(seg) {
  const ada = _segPlan.get(seg)
  if (ada) return ada
  let plan = 'font'
  if ([...seg].length > 1) {
    try {
      const c = createCanvas(72, 72); const x = c.getContext('2d')
      x.fillStyle = '#ffffff'; x.fillRect(0, 0, 72, 72)
      x.font = fontEmoji(56); x.fillStyle = '#ffffff'
      x.fillText(seg, 2, 52)
      const { data } = x.getImageData(0, 0, 72, 72)
      let berwarna = 0
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        if (Math.max(r, g, b) - Math.min(r, g, b) > 60) { berwarna++; if (berwarna > 40) break }
      }
      if (berwarna <= 40) plan = 'img'
    } catch { plan = 'font' }
  }
  _segPlan.set(seg, plan)
  return plan
}

// preload PNG fallback (async) — cuma buat segmen yg plan-nya 'img'
async function preloadEmojiFallback(texts) {
  await initCanvas()
  for (const t of texts) {
    if (!t) continue
    for (const seg of String(t).match(emojiRegex) ?? []) {
      const plan = rencanaSegmen(seg)
      if (plan !== 'img' || _segImg.has(seg)) continue
      let img = null
      const map = emojiMap()
      for (const k of _emojiKeys(seg)) if (map[k]) { try { img = await loadImage(Buffer.from(map[k], 'base64')) } catch { img = null } break }
      _segImg.set(seg, img)
    }
  }
}

function fillMixedText(ctx, text, startX, y, fontSize, isBold = false, align = 'left') {
  if (!text) return
  const segments = []; let lastIndex = 0; let match
  emojiRegex.lastIndex = 0
  while ((match = emojiRegex.exec(text)) !== null) {
    if (match.index > lastIndex) segments.push({ text: text.slice(lastIndex, match.index), isEmoji: false })
    segments.push({ text: match[0], isEmoji: true })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) segments.push({ text: text.slice(lastIndex), isEmoji: false })

  // ukur per segmen pakai font yg sesuai (emoji & teks bisa beda lebar)
  let totalWidth = 0
  for (const seg of segments) {
    if (seg.isEmoji) {
      const plan = rencanaSegmen(seg.text)
      if (plan === 'part') seg.w = [...seg.text].filter((ch) => ch !== '\u200D').length * fontSize
      else seg.w = fontSize                       // 'font' & 'img' sama: 1em
    } else {
      ctx.font = fontTeks(fontSize, isBold)
      seg.w = ctx.measureText(seg.text).width
    }
    totalWidth += seg.w
  }

  let currentX = align === 'center' ? startX - totalWidth / 2 : align === 'right' ? startX - totalWidth : startX
  for (const seg of segments) {
    if (!seg.isEmoji) {
      ctx.font = fontTeks(fontSize, isBold)
      ctx.fillText(seg.text, currentX, y)
    } else {
      const plan = rencanaSegmen(seg.text)
      const img = plan === 'img' ? _segImg.get(seg.text) : null
      if (img) {
        ctx.drawImage(img, currentX, y - fontSize + Math.round(fontSize * 0.14), fontSize, fontSize)
      } else {
        // 'font' normal, atau 'part' = pecah sequence ZWJ jadi emoji dasar
        const bagian = plan === 'part' ? [...seg.text].filter((ch) => ch !== '\u200D') : [seg.text]
        ctx.font = fontEmoji(fontSize)
        let x = currentX
        for (const b of bagian) {
          ctx.fillText(b, x, y)
          x += fontSize
        }
      }
    }
    currentX += seg.w
  }
}

// ─── hook tes (dipakai agent-helper/mock-emoji.test.mjs) ─────────────────────
export const __emojiRegex = emojiRegex
export let __emojiFontOk = false // set to true after initCanvas()
/** render satu emoji ke PNG lewat renderer ASLI (font + fallback) — buat tes */
export async function __renderEmojiPng(seg, fontSize = 80) {
  await initCanvas()
  await preloadEmojiFallback([seg]).catch(() => {})
  const side = Math.ceil(fontSize * 1.6)
  const c = createCanvas(side, side); const x = c.getContext('2d')
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, side, side)
  x.fillStyle = '#ffffff'
  fillMixedText(x, String(seg), 2, Math.round(fontSize * 1.2), fontSize, false, 'left')
  return c.toBuffer('image/png')
}
export const __segmentPlan = rencanaSegmen

function drawHeaderCameraIcon(ctx, x, y) {
  ctx.strokeStyle = '#aebac1'; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  const camW = 34; const camH = 25; const camR = 6
  ctx.beginPath(); ctx.roundRect(x, y, camW, camH, camR); ctx.stroke()
  ctx.beginPath(); ctx.roundRect(x + 10, y - 5, 14, 6, 2); ctx.stroke()
  ctx.beginPath(); ctx.arc(x + camW / 2, y + camH / 2, 6.5, 0, Math.PI * 2); ctx.stroke()
}

export async function createFakeChatCanvas(name, text, ppImage, timeStr, unreadCount = 0) {
  await initCanvas()
  await preloadEmojiFallback([name, text, timeStr]).catch(() => {})
  const W = 820; const H = 1458
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d')
  ctx.textBaseline = 'alphabetic'

  ctx.fillStyle = '#111111'; ctx.fillRect(0, 0, W, H)

  ctx.fillStyle = '#ffffff'; fillMixedText(ctx, 'WhatsApp', 30, 75, 42, true, 'left')
  drawHeaderCameraIcon(ctx, W - 110, 44)

  const dotX = W - 40; const dotY = 42; const dotR = 4.5; const dotGap = 12
  ctx.fillStyle = '#aebac1'
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(dotX, dotY + i * dotGap, dotR, 0, Math.PI * 2); ctx.fill() }

  const searchY = 105; const searchH = 68
  ctx.fillStyle = '#2a2a2a'; ctx.beginPath(); ctx.roundRect(20, searchY, W - 40, searchH, 34); ctx.fill()
  ctx.strokeStyle = '#8696a0'; ctx.lineWidth = 2.5
  ctx.beginPath(); ctx.arc(56, searchY + 34, 12, 0, Math.PI * 2); ctx.stroke()
  ctx.beginPath(); ctx.moveTo(65, searchY + 43); ctx.lineTo(73, searchY + 51); ctx.stroke()
  ctx.fillStyle = '#8696a0'; fillMixedText(ctx, 'Ask Meta AI or Search', 90, searchY + 43, 25, false, 'left')

  ctx.fillStyle = '#222222'; ctx.fillRect(0, searchY + searchH + 20, W, 1)

  const itemY = searchY + searchH + 25; const itemH = 110; const ppSize = 85; const ppX = 20; const ppCenterY = itemY + itemH / 2
  ctx.save(); ctx.beginPath(); ctx.arc(ppX + ppSize / 2, ppCenterY, ppSize / 2, 0, Math.PI * 2); ctx.closePath(); ctx.clip()
  if (ppImage) {
    // gambar yang BUKAN 1:1 di-CROP TENGAH jadi 1:1 dulu → ga stretch/gepeng.
    // (sebelumnya drawImage dipaksa ke kotak persegi → muka jadi melar)
    const iw = ppImage.width || ppSize
    const ih = ppImage.height || ppSize
    const sisi = Math.min(iw, ih)
    const sx = (iw - sisi) / 2
    const sy = (ih - sisi) / 2
    ctx.drawImage(ppImage, sx, sy, sisi, sisi, ppX, ppCenterY - ppSize / 2, ppSize, ppSize)
  }
  else { ctx.fillStyle = '#2a3942'; ctx.fillRect(ppX, ppCenterY - ppSize / 2, ppSize, ppSize) }
  ctx.restore()

  const textX = ppX + ppSize + 20
  ctx.fillStyle = '#ffffff'; fillMixedText(ctx, name, textX, ppCenterY - 20, 32, true, 'left')

  const maxPreviewW = W - textX - (unreadCount > 0 ? 110 : 30)
  let previewText = text; ctx.font = '26px Roboto'
  while (ctx.measureText(previewText).width > maxPreviewW && previewText.length > 0) previewText = previewText.slice(0, -1)
  if (previewText !== text) previewText += '...'
  ctx.fillStyle = '#8696a0'; fillMixedText(ctx, previewText, textX, ppCenterY + 30, 26, false, 'left')

  ctx.fillStyle = unreadCount > 0 ? '#25d366' : '#8696a0'; fillMixedText(ctx, timeStr, W - 20, ppCenterY - 25, 22, false, 'right')

  if (unreadCount > 0) {
    const badgeText = unreadCount > 99 ? '99+' : String(unreadCount)
    const badgeX = W - 40; const badgeY = ppCenterY + 22
    ctx.fillStyle = '#25d366'; ctx.beginPath(); ctx.arc(badgeX, badgeY, 22, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#111111'; fillMixedText(ctx, badgeText, badgeX, badgeY + 8, 24, false, 'center')
  }

  ctx.fillStyle = '#222222'; ctx.fillRect(textX, itemY + itemH + 10, W - textX, 1)

  const fabX = W - 150; const mainFabY = H - 180; const mainFabSize = 110; const mainFabR = 32
  ctx.fillStyle = '#25d366'; ctx.beginPath(); ctx.roundRect(fabX, mainFabY, mainFabSize, mainFabSize, mainFabR); ctx.fill()
  ctx.strokeStyle = '#111111'; ctx.lineWidth = 6; ctx.lineCap = 'round'
  const plusCX = fabX + mainFabSize / 2; const plusCY = mainFabY + mainFabSize / 2; const pLen = 22
  ctx.beginPath(); ctx.moveTo(plusCX - pLen, plusCY); ctx.lineTo(plusCX + pLen, plusCY); ctx.stroke()
  ctx.beginPath(); ctx.moveTo(plusCX, plusCY - pLen); ctx.lineTo(plusCX, plusCY + pLen); ctx.stroke()

  const metaFabY = mainFabY - 110; const metaFabSize = 90; const metaFabR = 26
  ctx.fillStyle = '#25d366'; ctx.beginPath(); ctx.roundRect(fabX + 10, metaFabY, metaFabSize, metaFabSize, metaFabR); ctx.fill()
  const metaCX = fabX + 10 + metaFabSize / 2; const metaCY = metaFabY + metaFabSize / 2
  ctx.fillStyle = '#ffffff'
  for (let i = 0; i < 10; i++) {
    const angle = (i * 2 * Math.PI) / 10
    const dx = metaCX + 22 * Math.cos(angle); const dy = metaCY + 22 * Math.sin(angle)
    ctx.beginPath(); ctx.arc(dx, dy, 4.5, 0, Math.PI * 2); ctx.fill()
  }

  return canvas.toBuffer('image/png')
}

/**
 * Bungkus render buat proses anak: terima BUFFER pp, bukan Image.
 */
export async function renderFakeChat({ name, text, ppBuffer, timeStr, unreadCount = 0 }) {
  await initCanvas()
  const img = await loadImage(Buffer.from(ppBuffer))
  return createFakeChatCanvas(name, text, img, timeStr, unreadCount)
}
