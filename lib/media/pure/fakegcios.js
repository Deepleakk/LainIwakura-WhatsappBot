/**
 * pure/fakegcios.js — kartu fake grup WhatsApp (gaya iOS).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/fakegcios.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.fakegcios`).
 */
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/ryyntwx/Image-rinn/refs/heads/main/IMG-20260825-WA0312.jpg'
const FONT_URL = 'https://fonts.gstatic.com/s/inter/v13/UcC73FwrK3iLTeHuS_fvQtMwCp50KnMa1ZL7W0Q5nw.woff2'

/**
 * @param {object} opts - { ppBuffer, nama, anggota }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeFakeGroup({ ppBuffer, nama, anggota }) {
  const { createCanvas, loadImage, ensureFont, downloadCached, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'fakegc')
  const BG_LOCAL = join(ASSETS_DIR, 'bg_fakegc.jpg')
  const FONT_LOCAL = join(ASSETS_DIR, 'Inter.woff2')

  await ensureFont(FONT_URL, FONT_LOCAL, 'Inter')
  await downloadCached(BG_URL, BG_LOCAL)

  const bgImg = await loadImage(BG_LOCAL)
  const ppImg = await loadImage(ppBuffer)

  const canvas = await createCanvas(bgImg.width, bgImg.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(bgImg, 0, 0, canvas.width, canvas.height)

  ctx.save()
  ctx.beginPath()
  ctx.arc(538, 362, 162, 0, Math.PI * 2, true)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(ppImg, 538 - 162, 362 - 162, 162 * 2, 162 * 2)
  ctx.restore()

  ctx.fillStyle = '#FFFFFF'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `900 64px Inter, sans-serif`
  ctx.fillText(nama, 540, 602)

  const prefixText = 'Grup • '
  ctx.font = `500 37px Inter, sans-serif`
  const prefixWidth = ctx.measureText(prefixText).width
  const totalWidth = prefixWidth + ctx.measureText(anggota).width
  const startX = 548 - totalWidth / 2

  ctx.fillStyle = '#8E8E93'
  ctx.textAlign = 'left'
  ctx.fillText(prefixText, startX, 684)

  ctx.fillStyle = '#34C759'
  ctx.fillText(anggota, startX + prefixWidth, 684)

  return canvas.encode('png')
}
