import { debugAktif, logWarn } from "./log.js"
/**
 * mediafetch.js (PATCH 9.5-fix-2)
 * Helper download media pesan (quoted / langsung) yang ANTI "media not found".
 *
 * Akar bug lama (kenapa sticker/swm MASIH gagal padahal udah ada fallback):
 *   1. requestMediaReupload EMANG NGEMBALIIN directPath BARU (hasil
 *      WaMediaRetryResult), tapi kode lama download ULANG dari source lama
 *      yang directPath-nya masih stale → gagal terus.
 *   2. requestMediaReupload(event) GAGAL untuk media yang di-REPLY — payload
 *      media (mediaKey) ada di contextInfo.quotedMessage, bukan di
 *      event.message, jadi resolveMediaPayload balikin null
 *      ("message has no downloadable media"). Sekarang dibikin SYNTHETIC
 *      source: key dari stanzaId quoted + message = quotedMessage.
 *
 * Urutan percobaan:
 *   1. client.message.download(source) resmi (bawa host & auth sesi).
 *   2. Gagal → requestMediaReupload (synthetic key buat media quoted)
 *      → hasil .directPath ditempel ke source (patch) → download ulang.
 *   3. Masih gagal → download langsung sekali lagi (tanpa patch).
 *   4. Buffer kosong = error jelas, bukan lanjut ke ffmpeg dengan file kosong.
 */

const catat = (...a) => { if (debugAktif()) console.log(...a) }

const MAX_BUFFER = 512 * 1024 * 1024 // 512MB safety cap
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage', 'ptvMessage']

async function streamToBuffer(stream) {
  const chunks = []
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  try { stream.destroy?.() } catch { }
  const buf = Buffer.concat(chunks)
  if (!buf.length) throw new Error('media kosong (0 byte) — coba kirim/reply ulang medianya')
  if (buf.length > MAX_BUFFER) throw new Error(`media kegedean (${(buf.length / 1024 / 1024).toFixed(1)}MB)`)
  return buf
}

// Buang envelope (viewOnce/ephemeral/document/sticker bersuara) lapis demi lapis.
// Owner 19 Des: media bisa datang dalam BANYAK bentuk — jangan cuma 5 kunci.
function unwrapMessage(msg) {
  let m = msg
  for (let i = 0; i < 8; i++) {
    const inner =
      m?.viewOnceMessage?.message ??
      m?.viewOnceMessageV2?.message ??
      m?.viewOnceMessageV2Extension?.message ??
      m?.ephemeralMessage?.message ??
      m?.documentWithCaptionMessage?.message ??
      m?.editedMessage?.message ??
      m?.deviceSentMessage?.message ??
      m?.associatedChildMessage?.message ??
      m?.audioStickerMessage?.message ??
      m?.lottieStickerMessage?.message
    if (!inner) break
    m = inner
  }
  return m
}

/** Sumber bisa berupa wrapper {message, rawMessage} (msg.quoted) → ambil isinya. */
function rapikanSumber(sumber) {
  if (!sumber || typeof sumber !== 'object') return sumber
  if (MEDIA_KEYS.some((k) => unwrapMessage(sumber)?.[k])) return sumber
  const dalam = sumber.message ?? sumber.rawMessage
  return dalam && typeof dalam === 'object' ? dalam : sumber
}

/** Ubah Buffer/Uint8Array/objek {type:'Buffer'} → proto.Message (data dari DB). */
async function keMessage(source) {
  if (!source) return null
  if (Buffer.isBuffer(source) || source instanceof Uint8Array) {
    try {
      const { proto } = await import('zapo-js')
      return proto.Message.decode(Buffer.from(source))
    } catch { return null }
  }
  if (source?.type === 'Buffer' && Array.isArray(source.data)) {
    try {
      const { proto } = await import('zapo-js')
      return proto.Message.decode(Buffer.from(source.data))
    } catch { return null }
  }
  return source
}

// Ambil pasangan { key, message } media quoted dari sebuah event reply
function quotedMediaSource(event) {
  try {
    const ctxInfo =
      event?.message?.extendedTextMessage?.contextInfo ??
      event?.message?.imageMessage?.contextInfo ??
      event?.message?.videoMessage?.contextInfo ??
      event?.message?.documentMessage?.contextInfo
    const quoted = ctxInfo?.quotedMessage
    if (!quoted) return null
    const inner = unwrapMessage(quoted)
    const hasMedia = MEDIA_KEYS.some(k => inner?.[k])
    if (!hasMedia) return null
    return {
      key: {
        // ID pesan ASLI yang bawa media = stanzaId dari quoted
        id: ctxInfo.stanzaId ?? event.key?.id,
        remoteJid: event.key?.remoteJid,
        fromMe: false,
        participant: ctxInfo.participant ?? event.key?.participant,
        isGroup: String(event.key?.remoteJid || '').endsWith('@g.us')
      },
      message: quoted
    }
  } catch {
    return null
  }
}

// Patch directPath BARU (hasil media retry) ke dalam salinan source.
// downloadMediaMessage zapo resolve payload via directPath + mediaKey +
// hash — jadi cukup ganti directPath-nya (url lama dikosongkan).
function withFreshDirectPath(source, directPath) {
  let clone = null
  try {
    // structuredClone aman buat Uint8Array/Buffer (mediaKey & hash tetap utuh)
    clone = structuredClone(source)
  } catch {
    try { clone = JSON.parse(JSON.stringify(source)) } catch { return null }
  }
  try {
    let node = unwrapMessage(clone)
    for (const k of MEDIA_KEYS) {
      if (node?.[k]) {
        node[k].directPath = directPath
        node[k].url = ''
        return clone
      }
    }
  } catch { }
  return null
}

// Ambil payload mediaKey sebagai Uint8Array dari sebuah message object
function extractMediaKey(message) {
  const inner = unwrapMessage(message)
  for (const k of MEDIA_KEYS) {
    const mk = inner?.[k]?.mediaKey
    if (mk) return mk
  }
  return null
}

/**
 * Download media jadi Buffer.
 * @param {object} client - zapo client
 * @param {object} source - message object (event.message / quotedMessage / { stickerMessage })
 * @param {object} [event] - event pesan masuk lengkap (buat requestMediaReupload)
 */
export async function downloadMediaBuffer(client, source, event) {
  if (!source) throw new Error('tidak ada media untuk didownload')
  source = await keMessage(source)
  if (!source) throw new Error('media tidak bisa dibaca (format pesan tidak dikenal)')
  source = rapikanSumber(source)

  const adaMedia = MEDIA_KEYS.some((k) => unwrapMessage(source)?.[k])
  if (!adaMedia) {
    const kunci = Object.keys(source || {}).slice(0, 6).join(', ') || 'kosong'
    throw new Error(`media tidak ada di pesan ini (kunci: ${kunci})`)
  }

  // PATCH 9.5-fix-4: log lebih detail untuk debugging sticker/media gagal load
  const sourceKeys = Object.keys(source || {}).filter(k => MEDIA_KEYS.includes(k))
  catat(`📥 [mediafetch] download ${sourceKeys.join('/') || 'no-media'} (src keys: ${Object.keys(source).slice(0, 5).join(',')})`)

  // ─── 1. Download resmi langsung ───────────────────────────────────────────
  try {
    const buf = await streamToBuffer(await client.message.download(source))
    catat(`✅ [mediafetch] direct download OK (${(buf.length / 1024).toFixed(1)}KB)`)
    return buf
  } catch (firstErr) {
    logWarn(`⚠️ [mediafetch] direct download gagal: ${firstErr.message} → coba requestMediaReupload`)
    if (!event?.key) throw firstErr

    // ─── 2. Minta server re-upload → pakai directPath BARU dari hasilnya ────
    const sources = []
    const quotedSrc = quotedMediaSource(event)
    if (quotedSrc) sources.push(quotedSrc)
    if (extractMediaKey(event.message)) sources.push({ key: event.key, message: event.message })

    for (const src of sources) {
      try {
        const retry = await client.message.requestMediaReupload(src)
        const freshPath = retry?.directPath
        if (freshPath) {
          catat(`🔄 [mediafetch] reupload OK, fresh directPath: ${freshPath.slice(0, 50)}...`)
          const target = (src === sources[0] && quotedSrc) ? quotedSrc.message : source
          const patched = withFreshDirectPath(target, freshPath) || withFreshDirectPath(source, freshPath)
          try {
            const buf = await streamToBuffer(await client.message.download(patched || source))
            catat(`✅ [mediafetch] patched download OK (${(buf.length / 1024).toFixed(1)}KB)`)
            return buf
          } catch (e2) {
            logWarn(`⚠️ [mediafetch] patched download gagal: ${e2.message} → coba source mentah`)
          }
        }
        const buf = await streamToBuffer(await client.message.download(source))
        catat(`✅ [mediafetch] raw download OK (${(buf.length / 1024).toFixed(1)}KB)`)
        return buf
      } catch (e3) {
        logWarn(`⚠️ [mediafetch] reupload path gagal: ${e3.message}`)
      }
    }

    // ─── 3. Upaya terakhir: download ulang source mentah ────────────────────
    logWarn(`⚠️ [mediafetch] semua retry gagal → fallback final raw download`)
    return await streamToBuffer(await client.message.download(source))
  }
}
