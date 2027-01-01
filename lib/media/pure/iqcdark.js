/**
 * pure/iqcdark.js — kartu chat quote gaya iPhone (dark theme).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/iqcdark.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.iqcdark`).
 */
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/ryyntwx/allimagerin/refs/heads/main/iqc-hytam.png'
const FONT_URL = 'https://fonts.gstatic.com/s/inter/v18/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuLyfAZ9hiJ-Ek-_EeA.woff2'

const BG_W = 941
const BG_H = 1671
const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

/**
 * Kalau imgBuffer diisi, bubble jadi gambar + caption opsional; kalau tidak,
 * bubble teks biasa.
 * @param {object} opts - { text, time, imgBuffer, caption }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeIqcDark({ text = 'Halo!', time = '00.00', imgBuffer = null, caption = '' }) {
  const {
    createCanvas, loadImage, createEmojiTextEngine,
    ensureFont, downloadCached, ensureAppleEmojiMap, MAKER_ASSETS_DIR
  } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'iqcdark')
  const BG_LOCAL = join(ASSETS_DIR, 'iqc-hytam.png')
  const FONT_LOCAL = join(ASSETS_DIR, 'Inter-Regular.ttf')

  await ensureFont(FONT_URL, FONT_LOCAL, 'InterRegular')
  await downloadCached(BG_URL, BG_LOCAL)
  const appleEmojiMap = await ensureAppleEmojiMap()
  const emoji = createEmojiTextEngine(appleEmojiMap)

  const canvas = await createCanvas(BG_W, BG_H)
  const ctx = canvas.getContext('2d')
  const bgImg = await loadImage(BG_LOCAL)
  ctx.drawImage(bgImg, 0, 0, BG_W, BG_H)

  const PERMANENT_TIME_X = 463
  const PERMANENT_TIME_Y = 8
  const PERMANENT_TIME_SIZE = 27

  ctx.fillStyle = '#ffffff'
  ctx.font = `${PERMANENT_TIME_SIZE}px InterRegular`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText(time, PERMANENT_TIME_X, PERMANENT_TIME_Y)

  const chatFontSize = 30
  const maxWidthLimit = 530
  const minBubbleWidth = 280
  const lineHeight = chatFontSize + 14
  const paddingX = 30
  const paddingY = 20
  const rad = 28
  const fixedX = 35
  const fixedBaseY = 946

  ctx.font = '22px InterRegular'
  const timeWidth = ctx.measureText(time).width

  let finalY, finalBubbleHeight, bubbleW

  function drawBubbleShape(x, y, w, h) {
    ctx.fillStyle = '#1c1c1e'
    ctx.beginPath()
    ctx.moveTo(x + rad, y)
    ctx.lineTo(x + w - rad, y)
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
    ctx.lineTo(x + w, y + h - rad)
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
    ctx.lineTo(x + rad, y + h)
    ctx.quadraticCurveTo(x + 8, y + h, x + 8, y + h - 8)
    ctx.lineTo(x + 8, y + rad)
    ctx.quadraticCurveTo(x + 8, y, x + rad, y)
    ctx.closePath()
    ctx.fill()

    ctx.beginPath()
    ctx.moveTo(x + 12, y + h - 20)
    ctx.quadraticCurveTo(x - 2, y + h - 4, x - 8, y + h)
    ctx.quadraticCurveTo(x + 6, y + h, x + 22, y + h - 2)
    ctx.closePath()
    ctx.fill()
  }

  if (!imgBuffer) {
    ctx.font = `${chatFontSize}px InterRegular`
    const chatLines = emoji.wrapText(ctx, text, maxWidthLimit, chatFontSize, `${chatFontSize}px InterRegular`)

    let longestW = 0
    chatLines.forEach(l => {
      const w = emoji.measureLine(ctx, l.trim(), chatFontSize)
      if (w > longestW) longestW = w
    })

    bubbleW = Math.max(longestW + paddingX * 2, timeWidth + 75, 180)

    const spaceTimeY = 12
    finalBubbleHeight = chatLines.length * lineHeight + paddingY + spaceTimeY + 22
    finalY = fixedBaseY - finalBubbleHeight

    drawBubbleShape(fixedX, finalY, bubbleW, finalBubbleHeight)

    ctx.save()
    ctx.fillStyle = '#ffffff'
    ctx.font = `${chatFontSize}px InterRegular`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    for (let i = 0; i < chatLines.length; i++) {
      const lineY = finalY + paddingY + i * lineHeight + chatFontSize / 2
      await emoji.drawTextWithEmojis(ctx, chatLines[i].trim(), fixedX + paddingX, lineY, chatFontSize)
    }
    ctx.restore()

    ctx.fillStyle = '#727278'
    ctx.font = '22px InterRegular'
    ctx.textAlign = 'right'
    ctx.textBaseline = 'top'
    ctx.fillText(time, fixedX + bubbleW - 22, finalY + finalBubbleHeight - 38)
  } else {
    const imgObj = await loadImage(imgBuffer)
    const imgAspect = imgObj.width / imgObj.height
    bubbleW = Math.min(Math.max(imgObj.width, minBubbleWidth), maxWidthLimit)
    const imgDrawH = Math.round(bubbleW / imgAspect)
    bubbleW = Math.max(bubbleW, timeWidth + 75)

    let captionLines = []
    if (caption) {
      ctx.font = `${chatFontSize}px InterRegular`
      captionLines = emoji.wrapText(ctx, caption, bubbleW - paddingX * 2, chatFontSize, `${chatFontSize}px InterRegular`)
    }

    const captionH = captionLines.length > 0 ? paddingY + captionLines.length * lineHeight : 0
    const timeRowH = 28
    finalBubbleHeight = imgDrawH + captionH + timeRowH + (captionLines.length > 0 ? 4 : 0)
    finalY = fixedBaseY - finalBubbleHeight

    drawBubbleShape(fixedX, finalY, bubbleW, finalBubbleHeight)

    ctx.save()
    ctx.beginPath()
    ctx.moveTo(fixedX + rad, finalY)
    ctx.lineTo(fixedX + bubbleW - rad, finalY)
    ctx.quadraticCurveTo(fixedX + bubbleW, finalY, fixedX + bubbleW, finalY + rad)
    ctx.lineTo(fixedX + bubbleW, finalY + imgDrawH)
    ctx.lineTo(fixedX + 8, finalY + imgDrawH)
    ctx.lineTo(fixedX + 8, finalY + rad)
    ctx.quadraticCurveTo(fixedX + 8, finalY, fixedX + rad, finalY)
    ctx.closePath()
    ctx.clip()
    ctx.drawImage(imgObj, fixedX, finalY, bubbleW, imgDrawH)
    ctx.restore()

    if (captionLines.length > 0) {
      ctx.save()
      ctx.fillStyle = '#ffffff'
      ctx.font = `${chatFontSize}px InterRegular`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      for (let i = 0; i < captionLines.length; i++) {
        const lineY = finalY + imgDrawH + paddingY + i * lineHeight + chatFontSize / 2
        await emoji.drawTextWithEmojis(ctx, captionLines[i].trim(), fixedX + paddingX, lineY, chatFontSize)
      }
      ctx.restore()
    }

    ctx.fillStyle = '#727278'
    ctx.font = '22px InterRegular'
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillText(time, fixedX + bubbleW - 22, finalY + finalBubbleHeight - timeRowH)
  }

  const emojiSize = Math.round(54 * 1.03)
  const emCardH = emojiSize + Math.round(44 * 1.03)
  const emCardW = Math.round(530 * 1.03)
  const emCardX = fixedX + 8
  const emCardY = finalY - emCardH - 18

  ctx.fillStyle = '#1c1c1e'
  ctx.beginPath()
  ctx.roundRect(emCardX, emCardY, emCardW, emCardH, [emCardH / 2])
  ctx.fill()

  const startX = emCardX + 55
  const spacingX = 76
  const emojiCY = emCardY + emCardH / 2 + 2

  for (let i = 0; i < Math.min(EMOJIS.length, 6); i++) {
    const img = await emoji.getEmojiImage(EMOJIS[i])
    const x = startX + i * spacingX
    if (img) ctx.drawImage(img, x - emojiSize / 2, emojiCY - emojiSize / 2, emojiSize, emojiSize)
  }

  ctx.fillStyle = '#8e8e93'
  ctx.font = `${Math.round(36 * 1.03)}px InterRegular`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('+', startX + 6 * spacingX - 8, emCardY + emCardH / 2 - 2)

  return canvas.encode('png')
}
