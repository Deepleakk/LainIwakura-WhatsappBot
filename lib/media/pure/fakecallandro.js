/**
 * pure/fakecallandro.js — kartu fake WhatsApp call (gaya Android).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/fakecallandro.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.fakecallandro`).
 */
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/ryyntwx/allimagerin/refs/heads/main/3b1a98bd-2ebd-4035-a645-f42556300408.png'
const FONT_BOLD_URL = 'https://fonts.gstatic.com/s/roboto/v30/KFOlCnqEu92Fr1MmWUlfBBc4AMP6lQ.woff2'
const FONT_REGULAR_URL = 'https://fonts.gstatic.com/s/roboto/v30/KFOmCnqEu92Fr1Mu4mxKKTU1Kg.woff2'

/**
 * @param {object} opts - { ppBuffer, nama, durasi }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeFakeCallAndro({ ppBuffer, nama, durasi }) {
  const {
    createCanvas, loadImage, createEmojiTextEngine,
    ensureFont, downloadCached, ensureAppleEmojiMap, MAKER_ASSETS_DIR
  } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'wacall_andro')
  const BG_LOCAL = join(ASSETS_DIR, 'template_call_new.png')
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
  const ppY = 728
  const ppRadius = 220

  ctx.save()
  ctx.beginPath()
  ctx.arc(ppX, ppY, ppRadius, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(avImg, ppX - ppRadius, ppY - ppRadius, ppRadius * 2, ppRadius * 2)
  ctx.restore()

  ctx.fillStyle = '#FFFFFF'
  await emoji.drawTextWithEmojisCenter(ctx, canvas.width / 2, nama, 75, 42, `700 42px RobotoWA, sans-serif`)

  ctx.fillStyle = '#AEBAC1'
  await emoji.drawTextWithEmojisCenter(ctx, canvas.width / 2, durasi, 130, 30, `400 30px RobotoWA, sans-serif`)

  return canvas.encode('png')
}
