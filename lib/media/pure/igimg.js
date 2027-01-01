/**
 * pure/igimg.js — kartu "story frame" Instagram (foto blur + PP + nama/username).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/igimg.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.igimg`).
 */
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/Image/igimg.png'
const FONT_SEMIBOLD_URL = 'https://fonts.gstatic.com/s/inter/v18/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuGKYAZ9hiJ-Ek-_EeA.woff2'
const FONT_REGULAR_URL = 'https://fonts.gstatic.com/s/inter/v18/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuLyfAZ9hiJ-Ek-_EeA.woff2'

const BG_W = 898
const BG_H = 1600

function roundedBottomClipPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y)
  ctx.closePath()
}

function getContainSize(img, w, h) {
  const imgRatio = img.width / img.height
  const boxRatio = w / h
  if (imgRatio > boxRatio) return { fw: w, fh: w / imgRatio }
  return { fw: h * imgRatio, fh: h }
}

function getCoverSize(img, w, h) {
  const imgRatio = img.width / img.height
  const boxRatio = w / h
  if (imgRatio > boxRatio) return { fw: h * imgRatio, fh: h }
  return { fw: w, fh: w / imgRatio }
}

function drawFoto(ctx, img, zone) {
  const { a, b, c, d, radius } = zone
  const x = c, y = a, w = d - c, h = b - a
  ctx.save()
  roundedBottomClipPath(ctx, x, y, w, h, radius ?? 0)
  ctx.clip()
  ctx.filter = 'blur(28px)'
  ctx.drawImage(img, x - 40, y - 40, w + 80, h + 80)
  ctx.filter = 'none'
  const { fw, fh } = getContainSize(img, w, h)
  ctx.drawImage(img, x + (w - fw) / 2, y + (h - fh) / 2, fw, fh)
  ctx.restore()
}

function drawPP(ctx, img, pp) {
  const { x, y, size } = pp
  const r = size / 2
  const dim = Math.min(img.width, img.height)
  const sx = (img.width - dim) / 2
  const sy = (img.height - dim) / 2
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(img, sx, sy, dim, dim, x - r, y - r, size, size)
  ctx.restore()
}

function resolveFontSize(ctx, text, maxWidth, fontSize, fontFamily, minFontSize = 10) {
  if (!maxWidth) return fontSize
  let size = fontSize
  while (size > minFontSize) {
    ctx.font = `${size}px ${fontFamily}`
    if (ctx.measureText(text).width <= maxWidth) break
    size -= 1
  }
  return Math.max(size, minFontSize)
}

/**
 * @param {object} opts - { photoBuffer, ppBuffer, nama, username }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeIgImg({ photoBuffer, ppBuffer, nama, username }) {
  const { createCanvas, loadImage, ensureFont, downloadCached, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'igimg')
  const BG_LOCAL = join(ASSETS_DIR, 'igimg.jpeg')
  const FONT_SEMIBOLD = join(ASSETS_DIR, 'Inter-SemiBold.woff2')
  const FONT_REGULAR = join(ASSETS_DIR, 'Inter-Regular.woff2')

  await ensureFont(FONT_SEMIBOLD_URL, FONT_SEMIBOLD, 'InterSemiBold')
  await ensureFont(FONT_REGULAR_URL, FONT_REGULAR, 'InterRegular')
  await downloadCached(BG_URL, BG_LOCAL)

  const config = {
    foto: { a: 136, b: 912, c: 38, d: 860, radius: 20 },
    pp: { x: 110, y: 82, size: 80 },
    namaTeks: { x: 170, y: 58, fontSize: 25, maxWidth: 500, minFontSize: 16, text: nama, color: '#feffff' },
    usernameTeks: { x: 170, y: 90, fontSize: 17, text: username, color: '#8c8d91' }
  }

  const canvas = await createCanvas(BG_W, BG_H)
  const ctx = canvas.getContext('2d')
  const bgImg = await loadImage(BG_LOCAL)
  ctx.drawImage(bgImg, 0, 0, BG_W, BG_H)

  const photoImg = await loadImage(photoBuffer)
  const ppImg = await loadImage(ppBuffer)

  drawFoto(ctx, photoImg, config.foto)

  // edge blur ring tipis mengikuti bentuk foto
  const { a, b, c, d, radius } = config.foto
  const x = c, y = a, w = d - c, h = b - a
  const { fw, fh } = getCoverSize(photoImg, w, h)
  ctx.save()
  ctx.beginPath()
  roundedBottomClipPath(ctx, x, y, w, h, radius)
  ctx.clip()
  ctx.filter = 'blur(10px)'
  ctx.drawImage(photoImg, x + (w - fw) / 2, y + (h - fh) / 2, fw, fh)
  ctx.filter = 'none'
  ctx.restore()

  // gambar ulang foto tajam di atas (lapisan blur cuma buat tepi)
  drawFoto(ctx, photoImg, config.foto)
  drawPP(ctx, ppImg, config.pp)

  ctx.save()
  const namaSize = resolveFontSize(ctx, config.namaTeks.text, config.namaTeks.maxWidth, config.namaTeks.fontSize, 'InterSemiBold', config.namaTeks.minFontSize)
  ctx.font = `${namaSize}px InterSemiBold`
  ctx.fillStyle = config.namaTeks.color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(config.namaTeks.text, config.namaTeks.x, config.namaTeks.y)
  ctx.restore()

  ctx.save()
  ctx.font = `${config.usernameTeks.fontSize}px InterRegular`
  ctx.fillStyle = config.usernameTeks.color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(config.usernameTeks.text, config.usernameTeks.x, config.usernameTeks.y)
  ctx.restore()

  return canvas.encode('png')
}
