/**
 * mediaheader.js — Helper bersama: siapkan header media (imageMessage /
 * documentMessage) buat kartu interactiveMessage.
 *
 * Dipake messagebuilder.js (NativeButton & NativeCarousel). Pola upload-nya
 * sama dengan carouselcard.js / catalog.js: normalisasi JPEG → upload CDN WA
 * → mapping field crypto lengkap. Upload yang balikin data gak lengkap =
 * gagal → balikin null (jangan pernah buat header media rusak).
 */

import axios from 'axios'
import { readFileSync, existsSync } from 'fs'
import { normalizeJpeg, makeJpegThumb } from './image.js'
import { logWarn } from "../handler/log.js"

const toBuffer = (obj) => {
  if (!obj) return undefined
  if (Buffer.isBuffer(obj)) return obj
  if (obj instanceof Uint8Array) return Buffer.from(obj)
  if (typeof obj === 'object') {
    const values = Object.values(obj)
    return Buffer.from(values)
  }
  return undefined
}

function validateUpload(uploaded) {
  return !!(
    uploaded &&
    typeof uploaded.url === 'string' && uploaded.url.length > 0 &&
    typeof uploaded.directPath === 'string' && uploaded.directPath.length > 0 &&
    uploaded.mediaKey &&
    uploaded.fileEncSha256
  )
}

async function loadImageBuffer(image) {
  if (Buffer.isBuffer(image)) return image
  if (image instanceof Uint8Array) return Buffer.from(image)
  if (typeof image === 'string') {
    if (image.startsWith('http://') || image.startsWith('https://')) {
      const res = await axios.get(image, { responseType: 'arraybuffer', timeout: 20000 })
      return Buffer.from(res.data)
    }
    if (existsSync(image)) return readFileSync(image)
  }
  return null
}

/**
 * Build header media buat kartu interaktif.
 * @param {object} client - zapo client
 * @param {'image'|'document'} kind
 * @param {Buffer|string} source - buffer, URL, atau path lokal
 * @param {object} [options] - { fileName, caption } buat document
 * @returns {Promise<object|null>} header { hasMediaAttachment: true, imageMessage|documentMessage } atau null kalau gagal
 */
export async function resolveMediaHeader(client, kind, source, options = {}) {
  try {
    const buf = await loadImageBuffer(source)
    if (!buf || !buf.length) return null

    if (kind === 'document') {
      const uploaded = await client.message.upload(buf, { type: 'document', mimetype: options.mimetype || 'application/pdf' })
      if (!validateUpload(uploaded)) return null

      return {
        hasMediaAttachment: true,
        documentMessage: {
          url: uploaded.url,
          directPath: uploaded.directPath,
          mediaKey: toBuffer(uploaded.mediaKey),
          fileSha256: toBuffer(uploaded.fileSha256),
          fileEncSha256: toBuffer(uploaded.fileEncSha256),
          fileLength: uploaded.fileLength ? Number(uploaded.fileLength) : buf.length,
          mediaKeyTimestamp: uploaded.mediaKeyTimestamp ? Number(uploaded.mediaKeyTimestamp) : Math.floor(Date.now() / 1000),
          mimetype: options.mimetype || 'application/pdf',
          fileName: options.fileName || 'file.pdf'
        }
      }
    }

    // default: image — normalisasi JPEG biar mimetype proto sesuai bytes
    const norm = await normalizeJpeg(buf)

    let thumbBuf
    try {
      thumbBuf = await makeJpegThumb(norm.buffer, 300, 300)
    } catch {
      thumbBuf = norm.buffer
    }

    const uploaded = await client.message.upload(norm.buffer, { type: 'image', mimetype: 'image/jpeg' })
    if (!validateUpload(uploaded)) return null

    return {
      hasMediaAttachment: true,
      imageMessage: {
        url: uploaded.url,
        directPath: uploaded.directPath,
        mediaKey: toBuffer(uploaded.mediaKey),
        fileSha256: toBuffer(uploaded.fileSha256),
        fileEncSha256: toBuffer(uploaded.fileEncSha256),
        fileLength: uploaded.fileLength ? Number(uploaded.fileLength) : norm.buffer.length,
        mediaKeyTimestamp: uploaded.mediaKeyTimestamp ? Number(uploaded.mediaKeyTimestamp) : Math.floor(Date.now() / 1000),
        mimetype: 'image/jpeg',
        jpegThumbnail: thumbBuf ? toBuffer(thumbBuf) : undefined,
        height: norm.height,
        width: norm.width
      }
    }
  } catch (err) {
    logWarn(`⚠️ [mediaheader] Gagal siapkan header ${kind}: ${err.message}`)
    return null
  }
}
