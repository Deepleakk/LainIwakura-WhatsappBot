/**
 * pure/igpost.js — mockup story Instagram (foto utama + username + bar like/comment/repost).
 *
 * Logika dipindah APA ADANYA dari `lib/handler/makerengines/igpost.js`.
 * Helper aset + `@napi-rs/canvas` + `@resvg/resvg-js` di-import LAZY di dalam
 * fungsi, jadi modul ini aman dibaca main thread tanpa nge-load Skia/lib native.
 * Dipanggil `lib/worker/jobs/maker.js` (op `maker.igpost`).
 */
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const BG_URL = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/igstory/storyig.png'
const FONT_URL = 'https://github.com/rsms/inter/raw/refs/heads/master/docs/font-files/Inter-Medium.woff2'

const ICON_URLS = {
  like: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/igstory/like.svg',
  comment: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/igstory/comment.svg',
  repost: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/igstory/repost.svg',
  share: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/igstory/share.svg',
  save: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/igstory/save.svg',
  verify: 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/igstory/verifyig.svg'
}
const ICON_COLOR = '#f9fdfe'
const VERIFY_COLOR = '#0095F6'

const CANVAS_W = 1080
const CANVAS_H = 1564
const CANVAS_BG_COLOR = '#0c0f14'
const OUTPUT_HEIGHT = 1400

const ICON_SIZE = 80
const BOTTOM_BAR_Y_OFFSET = 17
const ICON_Y = 1264 + BOTTOM_BAR_Y_OFFSET
const GAP_ICON_TO_TEXT = 24
const GAP_TEXT_TO_ICON = 43
const DEFAULT_X = { like: 22, comment: 256, repost: 459, share: 688, save: 978 }

const COUNT_FONT = '500 43px InterIG'
const COUNT_ZONE_Y = 1285 + BOTTOM_BAR_Y_OFFSET
const COUNT_ZONE_H = 48

const USERNAME_FONT = '500 38px InterIG'
const USERNAME_X = 159
const USERNAME_ZONE_Y = 58
const USERNAME_ZONE_H = 59
const VERIFY_SIZE = 40
const VERIFY_Y = 71
const GAP_USERNAME_VERIFY = 14

const AVATAR_CX = 83.5, AVATAR_CY = 85.5, AVATAR_R = 48.5
const AVATAR_DRAW = { x: 35, y: 37, w: 97, h: 97 }

const MAIN_PHOTO_ZONE = { x: -3, y: 157, w: 1089, h: 1089 }
const MAIN_PHOTO_BLUR = 28

function rasterizeSvg(Resvg, svgText, size) {
  const resvg = new Resvg(svgText, { fitTo: { mode: 'width', value: size } })
  return resvg.render().asPng()
}

async function tintImage(img, color) {
  const { createCanvas } = await import('../../handler/makerassets.js')
  const c = await createCanvas(img.width, img.height)
  const cx = c.getContext('2d')
  cx.drawImage(img, 0, 0)
  cx.globalCompositeOperation = 'source-in'
  cx.fillStyle = color
  cx.fillRect(0, 0, img.width, img.height)
  return c.encode('png')
}

async function setupIcons() {
  const { loadImage, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const [{ default: axios }] = await Promise.all([import('axios')])
  const ICONS_DIR = join(MAKER_ASSETS_DIR, 'igstory', 'icons')
  await mkdir(ICONS_DIR, { recursive: true })

  let Resvg
  try {
    ;({ Resvg } = await import('@resvg/resvg-js'))
  } catch {
    throw new Error('Package "@resvg/resvg-js" belum terinstall. Jalankan: npm install @resvg/resvg-js')
  }

  const icons = {}
  for (const [name, url] of Object.entries(ICON_URLS)) {
    const targetSize = name === 'verify' ? VERIFY_SIZE : ICON_SIZE
    const cachePath = join(ICONS_DIR, `${name}.png`)
    if (!existsSync(cachePath)) {
      const res = await axios.get(url, { responseType: 'arraybuffer' })
      const svgText = Buffer.from(res.data).toString('utf-8')
      const color = name === 'verify' ? VERIFY_COLOR : ICON_COLOR
      const rawPng = rasterizeSvg(Resvg, svgText, targetSize * 3)
      const tintedPng = await tintImage(await loadImage(rawPng), color)
      await writeFile(cachePath, tintedPng)
    }
    icons[name] = await loadImage(cachePath)
  }
  return icons
}

function computeBottomBarLayout(ctx, { like, comment, repost }) {
  ctx.font = COUNT_FONT
  const likeX = DEFAULT_X.like
  const likeTextX = likeX + ICON_SIZE + GAP_ICON_TO_TEXT
  const likeTextW = ctx.measureText(String(like)).width

  const minCommentX = likeTextX + likeTextW + GAP_TEXT_TO_ICON
  const commentX = Math.max(DEFAULT_X.comment, minCommentX)
  const commentTextX = commentX + ICON_SIZE + GAP_ICON_TO_TEXT
  const commentTextW = ctx.measureText(String(comment)).width

  const minRepostX = commentTextX + commentTextW + GAP_TEXT_TO_ICON
  const repostX = Math.max(DEFAULT_X.repost, minRepostX)
  const repostTextX = repostX + ICON_SIZE + GAP_ICON_TO_TEXT
  const repostTextW = ctx.measureText(String(repost)).width

  const minShareX = repostTextX + repostTextW + GAP_TEXT_TO_ICON
  const shareX = Math.max(DEFAULT_X.share, minShareX)

  return {
    like: { iconX: likeX, textX: likeTextX },
    comment: { iconX: commentX, textX: commentTextX },
    repost: { iconX: repostX, textX: repostTextX },
    share: { iconX: shareX },
    save: { iconX: DEFAULT_X.save }
  }
}

function computeUsernameLayout(ctx, username) {
  ctx.font = USERNAME_FONT
  const textW = ctx.measureText(username).width
  return { textX: USERNAME_X, verifyX: USERNAME_X + textW + GAP_USERNAME_VERIFY }
}

function drawIcon(ctx, img, x, y, size) {
  ctx.drawImage(img, x, y, size, size)
}

function drawCountText(ctx, text, x) {
  ctx.save()
  ctx.font = COUNT_FONT
  ctx.fillStyle = '#f9fdfe'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(text), x, COUNT_ZONE_Y + COUNT_ZONE_H / 2)
  ctx.restore()
}

function drawUsernameText(ctx, text, x) {
  ctx.save()
  ctx.font = USERNAME_FONT
  ctx.fillStyle = '#f9fdfe'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x, USERNAME_ZONE_Y + USERNAME_ZONE_H / 2)
  ctx.restore()
}

function drawAvatar(ctx, img) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(AVATAR_CX, AVATAR_CY, AVATAR_R, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  const crop = Math.min(img.width, img.height)
  const sx = (img.width - crop) / 2
  const sy = (img.height - crop) / 2
  ctx.drawImage(img, sx, sy, crop, crop, AVATAR_DRAW.x, AVATAR_DRAW.y, AVATAR_DRAW.w, AVATAR_DRAW.h)
  ctx.restore()
}

function drawMainPhoto(ctx, img, zone, blurPx = MAIN_PHOTO_BLUR) {
  const { x, y, w, h } = zone
  const imgRatio = img.width / img.height
  const boxRatio = w / h

  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  let cw, ch
  if (imgRatio > boxRatio) { ch = h; cw = ch * imgRatio } else { cw = w; ch = cw / imgRatio }
  ctx.filter = `blur(${blurPx}px)`
  ctx.drawImage(img, x - (cw - w) / 2, y - (ch - h) / 2, cw, ch)
  ctx.filter = 'none'

  let fw, fh
  if (imgRatio > boxRatio) { fw = w; fh = fw / imgRatio } else { fh = h; fw = fh * imgRatio }
  ctx.drawImage(img, x + (w - fw) / 2, y + (h - fh) / 2, fw, fh)

  ctx.restore()
}

/**
 * @param {object} opts - { profilePhotoBuffer, mainPhotoBuffer, username, like, comment, repost }
 * @returns {Promise<Buffer>} PNG
 */
export async function makeIgStory({ profilePhotoBuffer, mainPhotoBuffer, username = 'Nothing', like = 100, comment = 31, repost = 489 }) {
  const { createCanvas, loadImage, ensureFont, downloadCached, MAKER_ASSETS_DIR } = await import('../../handler/makerassets.js')
  const ASSETS_DIR = join(MAKER_ASSETS_DIR, 'igstory')
  const BG_LOCAL = join(ASSETS_DIR, 'bg.png')
  const FONT_LOCAL = join(ASSETS_DIR, 'Inter-Medium.woff2')

  await downloadCached(BG_URL, BG_LOCAL)
  await ensureFont(FONT_URL, FONT_LOCAL, 'InterIG')
  const icons = await setupIcons()

  const [bgImg, avatarImg, photoImg] = await Promise.all([
    loadImage(BG_LOCAL),
    loadImage(profilePhotoBuffer),
    loadImage(mainPhotoBuffer)
  ])

  const canvas = await createCanvas(CANVAS_W, CANVAS_H)
  const ctx = canvas.getContext('2d')

  ctx.fillStyle = CANVAS_BG_COLOR
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)
  ctx.drawImage(bgImg, 0, 0, CANVAS_W, CANVAS_H)

  drawMainPhoto(ctx, photoImg, MAIN_PHOTO_ZONE)
  drawAvatar(ctx, avatarImg)

  const uLayout = computeUsernameLayout(ctx, username)
  drawUsernameText(ctx, username, uLayout.textX)
  drawIcon(ctx, icons.verify, uLayout.verifyX, VERIFY_Y, VERIFY_SIZE)

  const bar = computeBottomBarLayout(ctx, { like, comment, repost })
  drawIcon(ctx, icons.like, bar.like.iconX, ICON_Y, ICON_SIZE)
  drawCountText(ctx, like, bar.like.textX)
  drawIcon(ctx, icons.comment, bar.comment.iconX, ICON_Y, ICON_SIZE)
  drawCountText(ctx, comment, bar.comment.textX)
  drawIcon(ctx, icons.repost, bar.repost.iconX, ICON_Y, ICON_SIZE)
  drawCountText(ctx, repost, bar.repost.textX)
  drawIcon(ctx, icons.share, bar.share.iconX, ICON_Y, ICON_SIZE)
  drawIcon(ctx, icons.save, bar.save.iconX, ICON_Y, ICON_SIZE)

  const cropH = Math.min(OUTPUT_HEIGHT, CANVAS_H)
  const finalCanvas = await createCanvas(CANVAS_W, cropH)
  const finalCtx = finalCanvas.getContext('2d')
  finalCtx.drawImage(canvas, 0, 0, CANVAS_W, cropH, 0, 0, CANVAS_W, cropH)

  return finalCanvas.encode('png')
}
