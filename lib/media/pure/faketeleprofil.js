/**
 * pure/faketeleprofil.js — kartu fake profil Telegram.
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/faketeleprofil.js`.
 * Helper aset + `@napi-rs/canvas` di-import LAZY di dalam fungsi, jadi modul ini
 * aman dibaca main thread tanpa nge-load Skia.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.faketeleprofil`).
 */
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/ryyntwx/Image-rinn/refs/heads/main/c8ac4ffc-618c-411c-b36c-45c06c7e5a5e.png'
const TTF_URL = 'https://cdn.jsdelivr.net/fontsource/fonts/roboto-mono@latest/latin-700-normal.ttf'
const FONT_NAME = 'TeleRobotoMono'

let fontRegistered = false

async function ensureTeleFont() {
  if (fontRegistered) return
  const [{ default: axios }, { GlobalFonts }, { logWarn }] = await Promise.all([
    import('axios'), import('../../handler/makerassets.js'), import('../../handler/log.js')
  ])
  try {
    const res = await axios.get(TTF_URL, { responseType: 'arraybuffer', headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 20000 })
    fontRegistered = GlobalFonts.register(Buffer.from(res.data), FONT_NAME)
  } catch (err) {
    logWarn('⚠️ [faketele] Gagal load font, pakai fallback:', err.message)
  }
}

/**
 * @param {object} opts - { ppBuffer, nama, ponsel, bio, username }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeFakeTelegram({ ppBuffer, nama, ponsel, bio, username }) {
  const { createCanvas, loadImage, downloadCached, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'faketele')
  const BG_LOCAL = join(ASSETS_DIR, 'bg_tele.png')

  await ensureTeleFont()
  await downloadCached(BG_URL, BG_LOCAL)

  const fontFamily = fontRegistered ? FONT_NAME : 'sans-serif'
  const usernameText = username.startsWith('@') ? username : '@' + username

  const bgImg = await loadImage(BG_LOCAL)
  const ppImg = await loadImage(ppBuffer)

  const canvas = await createCanvas(bgImg.width, bgImg.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(bgImg, 0, 0, canvas.width, canvas.height)

  const config = {
    pp: { x: 571, y: 244, r: 137 },
    nama: { y: 448, size: 50 },
    ponsel: { x: 80, y: 883, size: 35 },
    bio: { x: 83, y: 996, size: 36 },
    username: { x: 83, y: 1143, size: 38 }
  }

  ctx.save()
  ctx.beginPath()
  ctx.arc(config.pp.x, config.pp.y, config.pp.r, 0, Math.PI * 2, true)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(ppImg, config.pp.x - config.pp.r, config.pp.y - config.pp.r, config.pp.r * 2, config.pp.r * 2)
  ctx.restore()

  ctx.fillStyle = '#FFFFFF'
  ctx.font = `bold ${config.nama.size}px ${fontFamily}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(nama, canvas.width / 2, config.nama.y)

  ctx.textAlign = 'left'
  ctx.font = `${config.ponsel.size}px ${fontFamily}`
  ctx.fillText(ponsel, config.ponsel.x, config.ponsel.y)

  ctx.font = `${config.bio.size}px ${fontFamily}`
  ctx.fillText(bio, config.bio.x, config.bio.y)

  ctx.font = `${config.username.size}px ${fontFamily}`
  ctx.fillText(usernameText, config.username.x, config.username.y)

  return canvas.encode('png')
}
