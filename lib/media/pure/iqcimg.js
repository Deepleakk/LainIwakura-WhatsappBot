/**
 * pure/iqcimg.js — kartu "kontak baru tersimpan" gaya WhatsApp.
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/iqcimg.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.iqcimg`).
 */
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/Image/bg.jpg'
const FONT_SEMIBOLD_URL = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/Font/SFPRODISPLAYSEMIBOLD.ttf'
const FONT_REGULAR_URL = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/Font/SFPRODISPLAYREGULAR.OTF'

const WA_COLORS = [
  '#E53935', '#D81B60', '#8E24AA', '#5E35B1',
  '#1E88E5', '#039BE5', '#00897B', '#43A047',
  '#F4511E', '#FB8C00'
]

const CANVAS = { width: 1920, height: 3413 }
const ZONES = {
  namaAtas: { a: 980, b: 1080, c: 250, d: 630, fontSize: 55, maxChars: 25, font: 'SFProSemiBold', align: 'left' },
  foto: { a: 1125, b: 1713, c: 240, d: 830, radius: 28 },
  waktu: { a: 1750, b: 1860, c: 233, d: 424, fontSize: 45, maxChars: 10, font: 'SFProRegular', textColor: '#555555', align: 'center' },
  namaBawah: { a: 2701, b: 2880, c: 700, d: 1160, centerY: 2787, fontSize: 67, maxChars: 25, font: 'SFProSemiBold', textColor: '#100e0e', align: 'left' }
}

function drawText(ctx, text, zone, textColor) {
  const { a, b, c, d, fontSize, maxChars, font, align, centerY } = zone
  const str = String(text).slice(0, maxChars)
  const boxW = d - c
  const boxH = b - a
  const cy = centerY !== undefined ? centerY : a + boxH / 2
  const weight = font === 'SFProSemiBold' ? 'bold' : 'normal'

  let size = fontSize
  ctx.textBaseline = 'middle'
  while (size > 12) {
    ctx.font = `${weight} ${size}px ${font}`
    if (ctx.measureText(str).width <= boxW) break
    size -= 1
  }
  ctx.font = `${weight} ${size}px ${font}`
  ctx.fillStyle = textColor

  if (align === 'center') {
    ctx.textAlign = 'center'
    ctx.fillText(str, c + boxW / 2, cy)
  } else {
    ctx.textAlign = 'left'
    ctx.fillText(str, c, cy)
  }
}

async function drawFoto(ctx, img, zone) {
  const { roundRectPath } = await import('../../handler/makerassets.js')
  const { a, b, c, d, radius } = zone
  const x = c, y = a, w = d - c, h = b - a, r = radius || 28
  const imgRatio = img.width / img.height
  const boxRatio = w / h

  ctx.save()
  roundRectPath(ctx, x, y, w, h, r)
  ctx.clip()
  ctx.filter = 'blur(28px)'
  ctx.drawImage(img, x - 40, y - 40, w + 80, h + 80)
  ctx.filter = 'none'

  let fw, fh
  if (imgRatio > boxRatio) { fw = w; fh = fw / imgRatio } else { fh = h; fw = fh * imgRatio }
  ctx.drawImage(img, x + (w - fw) / 2, y + (h - fh) / 2, fw, fh)
  ctx.restore()
}

/**
 * @param {object} opts - { namaAtas, namaBawah, waktu, photoBuffer }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeSavedContact({ namaAtas, namaBawah, waktu, photoBuffer }) {
  const { createCanvas, loadImage, ensureFont, downloadCached, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'iqcimg')
  const BG_LOCAL = join(ASSETS_DIR, 'bg.jpg')
  const FONT_SEMIBOLD_LOCAL = join(ASSETS_DIR, 'SFPRODISPLAYSEMIBOLD.ttf')
  const FONT_REGULAR_LOCAL = join(ASSETS_DIR, 'SFPRODISPLAYREGULAR.otf')

  await ensureFont(FONT_SEMIBOLD_URL, FONT_SEMIBOLD_LOCAL, 'SFProSemiBold')
  await ensureFont(FONT_REGULAR_URL, FONT_REGULAR_LOCAL, 'SFProRegular')
  await downloadCached(BG_URL, BG_LOCAL)

  const namaColor = WA_COLORS[Math.floor(Math.random() * WA_COLORS.length)]

  const canvas = await createCanvas(CANVAS.width, CANVAS.height)
  const ctx = canvas.getContext('2d')

  const bgImg = await loadImage(BG_LOCAL)
  ctx.drawImage(bgImg, 0, 0, CANVAS.width, CANVAS.height)

  if (photoBuffer) {
    const photoImg = await loadImage(photoBuffer)
    await drawFoto(ctx, photoImg, ZONES.foto)
  }

  drawText(ctx, namaAtas, ZONES.namaAtas, namaColor)
  drawText(ctx, waktu, ZONES.waktu, ZONES.waktu.textColor)
  drawText(ctx, namaBawah, ZONES.namaBawah, ZONES.namaBawah.textColor)

  return canvas.encode('png')
}
