/**
 * pure/fakecallios.js — kartu fake WhatsApp call (gaya iOS).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/fakecallios.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.fakecallios`).
 */
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/ryyntwx/allimagerin/refs/heads/main/353dc125-a39c-4d27-9ba5-9ec7dfa6624a.png'
const FONT_BOLD_URL = 'https://fonts.gstatic.com/s/roboto/v30/KFOlCnqEu92Fr1MmWUlfBBc4AMP6lQ.woff2'
const FONT_REGULAR_URL = 'https://fonts.gstatic.com/s/roboto/v30/KFOmCnqEu92Fr1Mu4mxKKTU1Kg.woff2'

/**
 * @param {object} opts - { ppBuffer, nama, durasi }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeFakeCallIos({ ppBuffer, nama, durasi }) {
  const {
    createCanvas, loadImage, createEmojiTextEngine,
    ensureFont, downloadCached, ensureAppleEmojiMap, MAKER_ASSETS_DIR
  } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'wacall_ios')
  const BG_LOCAL = join(ASSETS_DIR, 'template_call.png')
  const FONT_BOLD = join(ASSETS_DIR, 'Roboto-Bold.ttf')
  const FONT_REGULAR = join(ASSETS_DIR, 'Roboto-Regular.ttf')

  await ensureFont(FONT_BOLD_URL, FONT_BOLD, 'RobotoWA')
  await ensureFont(FONT_REGULAR_URL, FONT_REGULAR, 'RobotoWA')
  await downloadCached(BG_URL, BG_LOCAL)

  const appleEmojiMap = await ensureAppleEmojiMap()
  const emoji = createEmojiTextEngine(appleEmojiMap)

  const avImg = await loadImage(ppBuffer)
  const bgImg = await loadImage(BG_LOCAL)

  const canvas = await createCanvas(bgImg.width, bgImg.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(bgImg, 0, 0, canvas.width, canvas.height)

  const ppX = canvas.width / 2
  const ppY = canvas.height * 0.50
  const ppRadius = canvas.width * 0.22

  ctx.save()
  ctx.beginPath()
  ctx.arc(ppX, ppY, ppRadius, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(avImg, ppX - ppRadius, ppY - ppRadius, ppRadius * 2, ppRadius * 2)
  ctx.restore()

  ctx.fillStyle = '#FFFFFF'
  await emoji.drawTextWithEmojisCenter(ctx, canvas.width / 2, nama, 75, 42, `700 42px RobotoWA, sans-serif`)

  ctx.fillStyle = '#C5C5C5'
  await emoji.drawTextWithEmojisCenter(ctx, canvas.width / 2, durasi, 133, 35, `400 35px RobotoWA, sans-serif`)

  return canvas.encode('png')
}
