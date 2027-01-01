/**
 * pure/fakechios.js — kartu fake channel WhatsApp (gaya iOS).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/fakechios.js`
 * (kanvas/posisi/font sama). Helper aset + `@napi-rs/canvas` di-import LAZY di
 * dalam fungsi, jadi modul ini aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.fakechios`).
 */
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/ryyntwx/Image-rinn/refs/heads/main/153a185e-f1de-4078-8042-fdfc56592c3d.png'
const FONT_URL = 'https://fonts.gstatic.com/s/inter/v13/UcC73FwrK3iLTeHuS_fvQtMwCp50KnMa1ZL7W0Q5nw.woff2'

/**
 * @param {object} opts - { ppBuffer, nama, pengikut, jam }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeFakeChannel({ ppBuffer, nama, pengikut, jam }) {
  const { createCanvas, loadImage, ensureFont, downloadCached, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'fakech')
  const BG_LOCAL = join(ASSETS_DIR, 'bg_fakech.png')
  const FONT_LOCAL = join(ASSETS_DIR, 'Inter.woff2')

  await ensureFont(FONT_URL, FONT_LOCAL, 'Inter')
  await downloadCached(BG_URL, BG_LOCAL)

  const bgImg = await loadImage(BG_LOCAL)
  const ppImg = await loadImage(ppBuffer)

  const canvas = await createCanvas(bgImg.width, bgImg.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(bgImg, 0, 0, canvas.width, canvas.height)

  const namaText = nama
  const pengikutText = `${pengikut} pengikut`
  const jamText = jam

  const config = {
    pp: { x: 585, y: 622, r: 213 },
    nama: { y: 908, maxSize: 68, maxWidth: 1000 },
    pengikut: { y: 995, size: 45 },
    jam: { x: 116, y: 63, size: 43 }
  }

  ctx.save()
  ctx.beginPath()
  ctx.arc(config.pp.x, config.pp.y, config.pp.r, 0, Math.PI * 2, true)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(ppImg, config.pp.x - config.pp.r, config.pp.y - config.pp.r, config.pp.r * 2, config.pp.r * 2)
  ctx.restore()

  ctx.fillStyle = '#FFFFFF'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  let fontSize = config.nama.maxSize
  ctx.font = `900 ${fontSize}px Inter, sans-serif`
  while (ctx.measureText(namaText).width > config.nama.maxWidth && fontSize > 14) {
    fontSize -= 2
    ctx.font = `900 ${fontSize}px Inter, sans-serif`
  }
  ctx.fillText(namaText, canvas.width / 2, config.nama.y)

  ctx.fillStyle = '#8E8E93'
  ctx.font = `500 ${config.pengikut.size}px Inter, sans-serif`
  ctx.fillText(pengikutText, canvas.width / 2, config.pengikut.y)

  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 ${config.jam.size}px Inter, sans-serif`
  ctx.textAlign = 'center'
  ctx.fillText(jamText, config.jam.x, config.jam.y)

  return canvas.encode('png')
}
