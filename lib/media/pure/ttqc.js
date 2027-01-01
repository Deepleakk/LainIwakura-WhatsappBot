/**
 * pure/ttqc.js — kartu chat quote gaya TikTok (bubble + menu balas/salin/dsb).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/ttqc.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.ttqc`).
 */
import { join } from 'node:path'

const TEMPLATE_URL = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/ttqc/qyzwa.png'

const FONT_ASSETS = [
  { file: 'PlusJakartaSans-Regular.ttf', url: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/ttqc/PlusJakartaSans-Regular.ttf', family: 'Plus Jakarta Sans' },
  { file: 'PlusJakartaSans-Medium.ttf', url: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/ttqc/PlusJakartaSans-Medium.ttf', family: 'Plus Jakarta Sans' },
  { file: 'PlusJakartaSans-Bold.ttf', url: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/ttqc/PlusJakartaSans-Bold.ttf', family: 'Plus Jakarta Sans' },
  { file: 'fa-solid-900.ttf', url: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/ttqc/fa-solid-900.ttf', family: 'Font Awesome 6 Free' },
  { file: 'NotoColorEmoji.ttf', url: 'https://github.com/googlefonts/noto-emoji/raw/main/fonts/NotoColorEmoji.ttf', family: 'Noto Color Emoji', localFallback: 'assets/fonts/NotoColorEmoji.ttf' }
]

const MENU_ICONS = [
  { unicode: '\uf3e5', text: 'Balas', color: '#000000' },
  { unicode: '\uf064', text: 'Teruskan', color: '#000000' },
  { unicode: '\uf0c5', text: 'Salin', color: '#000000' },
  { unicode: '\uf1ab', text: 'Terjemahkan', color: '#000000' },
  { unicode: '\uf2ed', text: 'Hapus untuk saya', color: '#000000' },
  { unicode: '\uf024', text: 'Laporkan', color: '#ea4335' }
]

const config = {
  topPPX: 183, topPPY: 83, topPPRadius: 42,
  topNameX: 250, topNameY: 82, topNameSize: 34,
  chatPPX: 75, chatPPRadius: 38,
  textX: 175, textY: 962,
  bubbleWidth: 520, textSize: 30,
  bubbleBgColor: '#ffffff', textColor: '#161823'
}

async function ensureAssets() {
  const { ensureFont, downloadCached, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'ttqc')
  const TEMPLATE_LOCAL = join(ASSETS_DIR, 'template.png')
  await downloadCached(TEMPLATE_URL, TEMPLATE_LOCAL)
  for (const f of FONT_ASSETS) {
    await ensureFont(f.url, join(ASSETS_DIR, f.file), f.family)
  }
}

function wrapText(ctx, text, maxWidth) {
  const words = text.split(/(\s+)/)
  const lines = []
  let currentLine = ''

  for (const word of words) {
    if (!word) continue
    if (word.trim() === '' && currentLine === '') continue

    const testLine = currentLine + word
    if (ctx.measureText(testLine).width > maxWidth) {
      if (currentLine !== '') {
        lines.push(currentLine.trimEnd())
        currentLine = word.trimStart()
      } else {
        lines.push(testLine)
        currentLine = ''
      }
    } else {
      currentLine = testLine
    }
  }
  if (currentLine.trim()) lines.push(currentLine.trimEnd())
  return lines
}

async function drawRoundedRect(ctx, x, y, w, h, r, fill, stroke = null, shadow = false) {
  const { roundRectPath } = await import('../../handler/makerassets.js')
  ctx.save()
  if (shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.05)'
    ctx.shadowBlur = 40
    ctx.shadowOffsetY = 12
  }
  ctx.fillStyle = fill
  roundRectPath(ctx, x, y, w, h, r)
  ctx.fill()
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke() }
  ctx.restore()
}

function drawCircleImage(ctx, img, cx, cy, r) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2)
  ctx.restore()
}

/**
 * @param {object} opts - { username, chatText, avatarBuffer }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeTtqc({ username, chatText, avatarBuffer }) {
  const { createCanvas, loadImage, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const TEMPLATE_LOCAL = join(MAKER_ASSETS_DIR, 'ttqc', 'template.png')

  await ensureAssets()

  const USERNAME = username || 'Someone'
  const CHAT_TEXT = chatText || '...'

  const templateImage = await loadImage(TEMPLATE_LOCAL)
  const avatarImage = await loadImage(avatarBuffer)

  const canvas = await createCanvas(1080 * 2, 2280 * 2)
  const ctx = canvas.getContext('2d')

  ctx.scale(2, 2)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  ctx.clearRect(0, 0, 1080, 2280)
  ctx.drawImage(templateImage, 0, 0, 1080, 2280)

  drawCircleImage(ctx, avatarImage, config.topPPX, config.topPPY, config.topPPRadius)

  ctx.font = `bold ${config.topNameSize}px 'Plus Jakarta Sans', 'Noto Color Emoji'`
  ctx.fillStyle = '#000000'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(USERNAME, config.topNameX, config.topNameY)

  ctx.font = `500 ${config.textSize}px 'Plus Jakarta Sans', 'Noto Color Emoji'`
  const lines = wrapText(ctx, CHAT_TEXT, config.bubbleWidth - 52)
  const lineH = config.textSize * 1.45

  let maxW = 0
  for (const l of lines) {
    const w = ctx.measureText(l).width
    if (w > maxW) maxW = w
  }

  const padX = 30, padY = 24
  const bubbleW = Math.max(maxW + padX * 2, 180)
  const bubbleH = lines.length * lineH + padY * 2
  const bubbleX = config.textX - padX
  const bubbleY = config.textY - padY

  drawCircleImage(ctx, avatarImage, config.chatPPX, bubbleY + bubbleH / 2, config.chatPPRadius)
  await drawRoundedRect(ctx, bubbleX, bubbleY, bubbleW, bubbleH, 35, config.bubbleBgColor)

  ctx.fillStyle = config.textColor
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  lines.forEach((line, i) => {
    const lineY = config.textY + i * lineH + config.textSize / 2
    ctx.fillText(line, config.textX, lineY)
  })

  const menuX = 90, menuY = bubbleY + bubbleH + 28
  await drawRoundedRect(ctx, menuX, menuY, 565, 580, 40, '#ffffff', 'rgba(0,0,0,0.02)', true)

  const itemH = 90, iconX = menuX + 60, labelX = menuX + 130
  MENU_ICONS.forEach((item, i) => {
    const cy = menuY + 25 + i * itemH + itemH / 2
    ctx.fillStyle = item.color
    ctx.font = `900 34px 'Font Awesome 6 Free'`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(item.unicode, iconX, cy)
    ctx.font = `500 34px 'Plus Jakarta Sans'`
    ctx.textAlign = 'left'
    ctx.fillText(item.text, labelX, cy)
  })

  ctx.restore()
  return canvas.encode('png')
}
