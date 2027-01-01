/**
 * pure/igqc.js — kartu chat DM Instagram (bubble teks + optional gambar + reaction bar).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/igqc.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.igqc`).
 */
import { join } from 'node:path'

const BG_URL = 'https://cdn.jsdelivr.net/gh/Ditzzx-vibecoder/Assets@main/Image/igqc.png'
const FONT_URL = 'https://fonts.gstatic.com/s/inter/v18/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuLyfAZ9hiJ-Ek-_EeA.woff2'

const CANVAS_SIZE = { width: 878, height: 1791 }

/**
 * @param {object} opts - { text, imgBuffer, menuTimeStr }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeIgQc({ text, imgBuffer, menuTimeStr }) {
  const {
    createCanvas, loadImage, createEmojiTextEngine,
    ensureFont, downloadCached, ensureAppleEmojiMap, MAKER_ASSETS_DIR
  } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'igqc')
  const BG_LOCAL = join(ASSETS_DIR, 'igqc.png')
  const FONT_LOCAL = join(ASSETS_DIR, 'Inter-Regular.ttf')

  await ensureFont(FONT_URL, FONT_LOCAL, 'InterRegular')
  await downloadCached(BG_URL, BG_LOCAL)
  const appleEmojiMap = await ensureAppleEmojiMap()
  const emoji = createEmojiTextEngine(appleEmojiMap)

  const canvas = await createCanvas(CANVAS_SIZE.width, CANVAS_SIZE.height)
  const ctx = canvas.getContext('2d')

  const bgImg = await loadImage(BG_LOCAL)
  ctx.drawImage(bgImg, 0, 0, CANVAS_SIZE.width, CANVAS_SIZE.height)

  const menuBoxTop = 985
  ctx.fillStyle = '#a1a4a9'
  ctx.font = '20px InterRegular'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(menuTimeStr, 72, menuBoxTop + 35)

  const maxWidthLimit = 530
  const maxImgWidthLimit = 420
  const minBubbleWidth = 280
  const paddingX = 30
  const paddingY = 22
  const fixedX = 38
  const bubbleBottom = menuBoxTop - 20

  const emCardH = 104
  const minEmCardY = 60

  const hasImg = !!imgBuffer
  const hasTxt = !!text

  const imgObj = hasImg ? await loadImage(imgBuffer) : null

  let chatFontSize = 30
  const minFontSize = 12
  let imageScale = 1.0

  let chatLines = []
  let lineHeight = 0
  let textBubbleH = 0
  let imgDrawW = 0
  let imgDrawH = 0
  let bubbleW = 0
  let textBubbleTop = 0
  let imgBubbleTop = 0
  let emCardY = 0
  let topmostY = 0

  while (chatFontSize >= minFontSize) {
    if (hasImg && hasTxt) {
      chatLines = emoji.wrapText(ctx, text, maxWidthLimit, chatFontSize, `${chatFontSize}px InterRegular`)
      lineHeight = chatFontSize + 14
      textBubbleH = (chatLines.length - 1) * lineHeight + chatFontSize + paddingY * 2
      textBubbleTop = bubbleBottom - textBubbleH

      const imgAspect = imgObj.width / imgObj.height
      const baseImgW = Math.min(Math.max(imgObj.width, minBubbleWidth), maxImgWidthLimit)
      imgDrawW = Math.round(baseImgW * imageScale)
      imgDrawH = Math.round(imgDrawW / imgAspect)

      imgBubbleTop = textBubbleTop - imgDrawH - 12
      topmostY = imgBubbleTop
    } else if (hasImg) {
      const imgAspect = imgObj.width / imgObj.height
      const baseImgW = Math.min(Math.max(imgObj.width, minBubbleWidth), maxImgWidthLimit)
      imgDrawW = Math.round(baseImgW * imageScale)
      imgDrawH = Math.round(imgDrawW / imgAspect)
      imgBubbleTop = bubbleBottom - imgDrawH
      topmostY = imgBubbleTop
    } else {
      chatLines = emoji.wrapText(ctx, text, maxWidthLimit, chatFontSize, `${chatFontSize}px InterRegular`)
      lineHeight = chatFontSize + 14
      textBubbleH = (chatLines.length - 1) * lineHeight + chatFontSize + paddingY * 2
      textBubbleTop = bubbleBottom - textBubbleH
      topmostY = textBubbleTop
    }

    emCardY = topmostY - emCardH - 20
    if (emCardY >= minEmCardY) break

    if (hasTxt) {
      chatFontSize -= 1
    } else if (hasImg) {
      imageScale -= 0.05
      if (imageScale < 0.3) break
    }
  }

  if (hasImg) {
    const currentImgTop = hasTxt ? imgBubbleTop : topmostY
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(fixedX, currentImgTop, imgDrawW, imgDrawH, [24])
    ctx.closePath()
    ctx.clip()
    ctx.drawImage(imgObj, fixedX, currentImgTop, imgDrawW, imgDrawH)
    ctx.restore()
  }

  if (hasTxt) {
    const currentTextTop = hasImg ? textBubbleTop : topmostY
    const currentTextHeight = textBubbleH

    ctx.font = `${chatFontSize}px InterRegular`
    let longestW = 0
    chatLines.forEach(l => {
      const w = emoji.measureLine(ctx, l.trim(), chatFontSize)
      if (w > longestW) longestW = w
    })

    bubbleW = Math.max(longestW + paddingX * 2, 180)

    const rad = 25
    ctx.fillStyle = '#262628'
    ctx.beginPath()
    ctx.moveTo(fixedX + 8, currentTextTop)
    ctx.lineTo(fixedX + bubbleW - rad, currentTextTop)
    ctx.quadraticCurveTo(fixedX + bubbleW, currentTextTop, fixedX + bubbleW, currentTextTop + rad)
    ctx.lineTo(fixedX + bubbleW, currentTextTop + currentTextHeight - rad)
    ctx.quadraticCurveTo(fixedX + bubbleW, currentTextTop + currentTextHeight, fixedX + bubbleW - rad, currentTextHeight + currentTextTop)
    ctx.lineTo(fixedX + rad, currentTextTop + currentTextHeight)
    ctx.quadraticCurveTo(fixedX, currentTextTop + currentTextHeight, fixedX, currentTextTop + currentTextHeight - rad)
    ctx.lineTo(fixedX, currentTextTop + 8)
    ctx.quadraticCurveTo(fixedX, currentTextTop, fixedX + 8, currentTextTop)
    ctx.closePath()
    ctx.fill()

    ctx.beginPath()
    ctx.moveTo(fixedX + 4, currentTextTop + 20)
    ctx.quadraticCurveTo(fixedX - 10, currentTextTop + 4, fixedX - 16, currentTextTop)
    ctx.quadraticCurveTo(fixedX - 2, currentTextTop, fixedX + 14, currentTextTop + 2)
    ctx.closePath()
    ctx.fill()

    ctx.save()
    ctx.fillStyle = '#eff0f4'
    ctx.font = `${chatFontSize}px InterRegular`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    for (let i = 0; i < chatLines.length; i++) {
      const lineY = currentTextTop + paddingY + i * lineHeight + chatFontSize / 2
      await emoji.drawTextWithEmojis(ctx, chatLines[i].trim(), fixedX + paddingX, lineY, chatFontSize)
    }
    ctx.restore()
  }

  const emojis = ['❤️', '😂', '😮', '😢', '😡', '👍']
  const emojiSize = 56
  const emCardW = 600
  const emCardX = fixedX - 6

  ctx.fillStyle = '#222328'
  ctx.beginPath()
  ctx.roundRect(emCardX, emCardY, emCardW, emCardH, [emCardH / 2])
  ctx.fill()

  const startX = emCardX + 52
  const spacingX = 80
  const emojiCY = emCardY + emCardH / 2

  for (let i = 0; i < Math.min(emojis.length, 6); i++) {
    const img = await emoji.getEmojiImage(emojis[i])
    if (img) ctx.drawImage(img, startX + i * spacingX - emojiSize / 2, emojiCY - emojiSize / 2, emojiSize, emojiSize)
  }

  ctx.fillStyle = '#8e8e93'
  ctx.font = '42px InterRegular'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('+', startX + 6 * spacingX - 2, emCardY + emCardH / 2 - 2)

  return canvas.encode('png')
}
