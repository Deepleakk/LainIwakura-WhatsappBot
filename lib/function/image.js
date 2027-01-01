import { jalankanSharp } from '../media/sharp-pool.js'

/**
 * Normalisasi gambar buat header kartu interaktif (carousel / catalog card).
 *
 * PENTING: poster dari internet sering kali PNG / WEBP, sedangkan proto
 * imageMessage dikirim dengan mimetype 'image/jpeg'. Kalau bytes-nya bukan
 * JPEG asli, sebagian client WhatsApp nolak render kartunya → muncul error
 * "you sent a WhatsApp message but your version of WhatsApp is not supported"
 * atau foto gak muncul.
 *
 * Helper ini memaksa SEMUA gambar jadi JPEG asli (alpha ditumpuk putih),
 * diperkecil ke max 1024px biar upload enteng & render aman.
 *
 * @param {Buffer} imgBuf - buffer gambar apa saja (jpeg/png/webp/gif frame)
 * @returns {Promise<{ buffer: Buffer, width: number, height: number }>}
 */
export async function normalizeJpeg(imgBuf) {
  // Sharp/libvips di proses ANAK (pool): hasil & dimensi balik lewat IPC,
  // main thread ga pernah nge-load libvips.
  return jalankanSharp('sharp.jpegNormalize', {
    buffer: imgBuf,
    maxWidth: 1024,
    maxHeight: 1024,
    quality: 85,
  })
}

/**
 * Thumbnail kecil (JPEG) buat jpegThumbnail di proto imageMessage.
 */
export async function makeJpegThumb(imgBuf, width = 300, height = 200) {
  return jalankanSharp('sharp.jpegThumb', {
    buffer: imgBuf,
    width,
    height,
    quality: 75,
  })
}

/**
 * Bersihin contextInfo SEBELUM dipasang ke pesan interaktif (carousel /
 * catalog card / button card). quotedMessage mentah dari event (proto
 * lengkap + metadata device) bikin kartu interaktif gampang gagal render
 * di sebagian client ("version not supported" / pesan diem aja gak muncul).
 *
 * PATCH 9.5-fix-2: field QUOTE sekarang DISELAMATKAN (stanzaId/participant/
 * remoteJid/quotedMessage) — biar kartu katalog (DesignType.Reply 3) bisa
 * nyantol sebagai reply ke pesan user. quotedMessage-nya di-strip contextInfo
 * nested + metadata device biar tetap ringan & aman render.
 *
 * @param {object|undefined} contextInfo
 * @returns {object|undefined}
 */
export function sanitizeCardContext(contextInfo) {
  if (!contextInfo || typeof contextInfo !== 'object') return undefined
  const clean = {}
  if (Array.isArray(contextInfo.mentionedJid) && contextInfo.mentionedJid.length) {
    clean.mentionedJid = contextInfo.mentionedJid
  }
  if (contextInfo.isForwarded) clean.isForwarded = true
  if (contextInfo.forwardingScore) clean.forwardingScore = contextInfo.forwardingScore

  // PATCH 9.5-fix-2: quote ringan buat kartu katalog — 3 field kunci +
  // quotedMessage yang udah dibersihin dari contextInfo nested & metadata.
  if (contextInfo.stanzaId && contextInfo.quotedMessage) {
    try {
      clean.stanzaId = String(contextInfo.stanzaId)
      clean.participant = String(contextInfo.participant || '')
      clean.remoteJid = String(contextInfo.remoteJid || '')
      const q = { ...contextInfo.quotedMessage }
      for (const key of Object.keys(q)) {
        if (q[key] && typeof q[key] === 'object' && !Buffer.isBuffer(q[key])) {
          const inner = { ...q[key] }
          delete inner.contextInfo
          delete inner.messageContextInfo
          q[key] = inner
        }
      }
      clean.quotedMessage = q
    } catch { /* quote gagal disusun → kartu tetap jalan tanpa quote */ }
  }

  return Object.keys(clean).length ? clean : undefined
}
