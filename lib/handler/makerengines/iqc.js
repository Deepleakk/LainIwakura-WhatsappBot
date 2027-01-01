import { join } from 'node:path'
import {
  createCanvas, loadImage, createEmojiTextEngine,
  ensureFont, downloadCached, ensureAppleEmojiMap, MAKER_ASSETS_DIR
} from '../makerassets.js'

const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'iqc')
const BG_LOCAL = join(ASSETS_DIR, 'Iqcbyrin.png')
const BG_URL = 'https://raw.githubusercontent.com/ryyntwx/allimagerin/refs/heads/main/Iqcbyrin.png'

const INTER_FONTS = [
  { url: 'https://fonts.gstatic.com/s/inter/v18/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuLyfAZ9hiJ-Ek-_EeA.woff2', file: 'Inter-Regular.ttf' },
  { url: 'https://fonts.gstatic.com/s/inter/v18/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuI6fAZ9hiJ-Ek-_EeA.woff2', file: 'Inter-Medium.ttf' },
  { url: 'https://fonts.gstatic.com/s/inter/v18/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuFuYAZ9hiJ-Ek-_EeA.woff2', file: 'Inter-SemiBold.ttf' }
]

const BG_W = 906
const BG_H = 1736
const SX = BG_W / 1080
const SY = BG_H / 2280

const defaultState = {
  bubbleColor: '#ffc5d5',
  textColor: '#111111',
  timeColor: '#5e4146',
  tickColor: '#8c1d2c',
  fontSize: Math.round(45 * SX),
  bubbleWidth: Math.round(746 * SX),
  showReaction: true,
  emojiSize: Math.round(90 * SX),
  emojis: ['👍', '❤️', '😂', '😮', '😢', '🙏'],
  offsetX: 20,
  offsetY: 0
}

function drawRoundedRect(ctx, x, y, w, h, r) {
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

/**
 * Generate kartu chat quote gaya iPhone (bubble pink + reaction bar).
 * @param {object} opts - { text, time }
 */
export async function makeIqc({ text, time }) {
  for (const f of INTER_FONTS) {
    await ensureFont(f.url, join(ASSETS_DIR, f.file), 'Inter')
  }
  await downloadCached(BG_URL, BG_LOCAL)
  const appleEmojiMap = await ensureAppleEmojiMap()
  const emoji = createEmojiTextEngine(appleEmojiMap)

  const s = { ...defaultState, text: text ?? 'Halo!', time: time ?? '00.00' }

  const canvas = await createCanvas(BG_W, BG_H)
  const ctx = canvas.getContext('2d')
  const bgImg = await loadImage(BG_LOCAL)
  ctx.drawImage(bgImg, 0, 0, BG_W, BG_H)

  const rightPadding = Math.round(80 * SX)
  const textPaddingX = Math.round(36 * SX)
  const paddingTop = Math.round(28 * SY)
  const paddingBottom = Math.round(28 * SY)
  const bRadius = Math.round(32 * SX)
  const menuTopBorderY = Math.round(1276 * SY)
  const timeFontSize = Math.round(23 * SX)

  ctx.font = `600 ${timeFontSize}px Inter`
  const timeMetrics = ctx.measureText(s.time)
  const ticksWidth = Math.round(34 * SX)
  const timestampWidth = timeMetrics.width + ticksWidth + Math.round(12 * SX)
  const timestampHeight = timeFontSize

  const textLimitW = s.bubbleWidth - textPaddingX * 2
  const textLines = emoji.wrapText(ctx, s.text, textLimitW, s.fontSize, `500 ${s.fontSize}px Inter`)

  const lineWidths = textLines.map(line => emoji.measureLine(ctx, line, s.fontSize))
  const maxLineWidth = Math.max(...lineWidths, 0)

  let bubbleActualW = 0
  let timestampOnNewRow = false
  const minBubbleW = Math.round(280 * SX)

  if (textLines.length === 1) {
    bubbleActualW = maxLineWidth + textPaddingX * 2 + timestampWidth + Math.round(35 * SX)
  } else {
    const lastLineWidth = lineWidths[textLines.length - 1] || 0
    if (lastLineWidth + timestampWidth + Math.round(35 * SX) <= maxLineWidth) {
      bubbleActualW = maxLineWidth + textPaddingX * 2
    } else if (lastLineWidth + timestampWidth + Math.round(35 * SX) <= textLimitW) {
      bubbleActualW = lastLineWidth + timestampWidth + Math.round(35 * SX) + textPaddingX * 2
    } else {
      bubbleActualW = maxLineWidth + textPaddingX * 2
      timestampOnNewRow = true
    }
  }

  if (bubbleActualW < minBubbleW) bubbleActualW = minBubbleW
  if (bubbleActualW > s.bubbleWidth) bubbleActualW = s.bubbleWidth

  const bubbleX = BG_W - bubbleActualW - rightPadding
  const lineGap = Math.round(12 * SY)
  const textTotalHeight = textLines.length * s.fontSize + (textLines.length - 1) * lineGap

  let bubbleHeight
  if (timestampOnNewRow) {
    bubbleHeight = paddingTop + textTotalHeight + Math.round(16 * SY) + timestampHeight + paddingBottom
  } else {
    bubbleHeight = paddingTop + textTotalHeight + paddingBottom
  }

  const currentBubbleY = menuTopBorderY - bubbleHeight - Math.round(28 * SY)

  ctx.save()
  ctx.translate(s.offsetX, s.offsetY)

  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.05)'
  ctx.shadowBlur = 20
  ctx.shadowOffsetY = 6
  ctx.fillStyle = s.bubbleColor
  drawRoundedRect(ctx, bubbleX, currentBubbleY, bubbleActualW, bubbleHeight, bRadius)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(bubbleX + bubbleActualW - Math.round(15 * SX), currentBubbleY + bubbleHeight - 5)
  ctx.lineTo(bubbleX + bubbleActualW + Math.round(10 * SX), currentBubbleY + bubbleHeight - 5)
  ctx.quadraticCurveTo(
    bubbleX + bubbleActualW + Math.round(2 * SX),
    currentBubbleY + bubbleHeight - Math.round(20 * SY),
    bubbleX + bubbleActualW - Math.round(1 * SX),
    currentBubbleY + bubbleHeight - Math.round(32 * SY)
  )
  ctx.closePath()
  ctx.fillStyle = s.bubbleColor
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.fillStyle = s.textColor
  ctx.font = `400 ${s.fontSize}px Inter`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < textLines.length; i++) {
    const lineY = currentBubbleY + paddingTop + i * (s.fontSize + lineGap) + s.fontSize / 2
    await emoji.drawTextWithEmojis(ctx, textLines[i], bubbleX + textPaddingX, lineY, s.fontSize)
  }
  ctx.restore()

  ctx.save()
  const timeX = bubbleX + bubbleActualW - textPaddingX - timestampWidth
  let timeY
  if (timestampOnNewRow) {
    timeY = currentBubbleY + bubbleHeight - paddingBottom - timestampHeight + Math.round(4 * SY)
  } else {
    const lastLineTop = currentBubbleY + paddingTop + (textLines.length - 1) * (s.fontSize + lineGap)
    timeY = lastLineTop + s.fontSize - timestampHeight + Math.round(2 * SY)
  }

  ctx.fillStyle = s.timeColor
  ctx.font = `600 ${timeFontSize}px Inter`
  ctx.textBaseline = 'top'
  ctx.fillText(s.time, timeX, timeY)

  const tickX = timeX + timeMetrics.width + Math.round(10 * SX)
  const t = n => Math.round(n * SX)
  const tickY = timeY + timeFontSize / 2 - t(8)

  ctx.strokeStyle = s.tickColor
  ctx.lineWidth = 3.6 * SX
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  ctx.beginPath()
  ctx.moveTo(tickX, tickY + t(8))
  ctx.lineTo(tickX + t(6), tickY + t(14))
  ctx.lineTo(tickX + t(16), tickY + t(2))
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(tickX + t(7), tickY + t(8))
  ctx.lineTo(tickX + t(7) + t(6), tickY + t(14))
  ctx.lineTo(tickX + t(7) + t(16), tickY + t(2))
  ctx.stroke()
  ctx.restore()

  if (s.showReaction) {
    ctx.save()
    const emojiNum = s.emojis.length
    const startPad = Math.round(52 * SX)
    const plusBtnW = Math.round(80 * SX)
    const rxHeight = Math.round(160 * SX)
    const emojiSpacing = Math.round(110 * SX)
    const rxWidth = startPad + (emojiNum - 1) * emojiSpacing + emojiSpacing * 0.5 + plusBtnW + startPad * 0.5

    const rxX = bubbleX + bubbleActualW - rxWidth + Math.round(15 * SX)
    const rxY = currentBubbleY - rxHeight - 15
    const rxRadius = rxHeight / 2

    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.10)'
    ctx.shadowBlur = 36
    ctx.shadowOffsetY = 16
    ctx.fillStyle = '#FFFFFF'
    drawRoundedRect(ctx, rxX, rxY, rxWidth, rxHeight, rxRadius)
    ctx.fill()
    ctx.restore()

    const emojiCY = rxY + rxHeight / 2
    for (let i = 0; i < emojiNum; i++) {
      const img = await emoji.getEmojiImage(s.emojis[i])
      const x = rxX + startPad + i * emojiSpacing
      if (img) ctx.drawImage(img, x - s.emojiSize / 2, emojiCY - s.emojiSize / 2, s.emojiSize, s.emojiSize)
    }

    const plusX = rxX + startPad + (emojiNum - 1) * emojiSpacing + Math.round(90 * SX)
    const plusY = emojiCY
    const plusR = Math.round(38 * SX)
    const arm = Math.round(13 * SX)
    ctx.beginPath()
    ctx.arc(plusX, plusY, plusR, 0, Math.PI * 2)
    ctx.fillStyle = '#E5E5EA'
    ctx.fill()
    ctx.strokeStyle = '#8E8E93'
    ctx.lineWidth = 4.5 * SX
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(plusX - arm, plusY); ctx.lineTo(plusX + arm, plusY)
    ctx.moveTo(plusX, plusY - arm); ctx.lineTo(plusX, plusY + arm)
    ctx.stroke()
    ctx.restore()
  }

  ctx.restore()

  return canvas.encode('png')
}
