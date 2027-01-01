/**
 * reply.js
 * Helper buat kirim pesan dengan reply/quote ke pesan user.
 *
 * PATCH 9.5:
 * - CASE 4 BARU: Fake WhatsApp quoted message — quoted-nya nampilin
 *   "{totalfitur} {namabot}\n{pesan yg user kirim}". Daftar di setreply.js.
 * - Semua case sekarang dukung mentions ({ mentions: [jid, ...] }) biar
 *   reply yang butuh tag (@user) tetap bisa ikut design seragam.
 * - getTotalFiturCount(): hitung total fitur (command) buat case 4.
 *
 * PATCH 9.5-fix-2:
 * - CASE 4: participant quoted diganti ke 0@s.whatsapp.net (gaya quoted
 *   resmi WhatsApp — dulu pakai nomor bot).
 * - FIX "kadang reply nyantol ke chat orang lain / chat bot sendiri":
 *   context per-command (event + teks command user) disimpan pas command
 *   di-dispatch, dipakai design wrapper selama command jalan, lalu
 *   dibuang. Dulu wrapper pakai "pesan masuk terakhir per chat" — di grup
 *   rame bisa nyantol ke chat orang, dan teks quoted case 4 ambil dari
 *   RESPON bot (bukan command user).
 */

import { BotConfig } from '../../config.js'
import { logWarn, sendCatalog } from '../function/catalog.js'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { jalankanSharp } from '../media/sharp-pool.js'

// Catatan Patch 9.5-fix-4:
// - _adThumbCache statik dihapus. Thumbnail AdReply sekarang di-shuffle acak
//   tiap pengiriman dari folder assets/image/Shuffle (small thumbnail,
//   renderLargerThumbnail: false), supaya banner gak monoton & gak besar-besar.
// - realQuoted() tetap sync & gak inject externalAdReply (kalau sync gak bisa
//   await sharp). externalAdReply banner hanya di-inject di case 2 path &
//   buildMediaContextInfo() (keduanya async).

/**
 * Ambil thumbnail JPEG kecil (untuk AdReply banner case 2) dari folder
 * Shuffle secara acak tiap dipanggil. Normalize ke ~256x256 JPEG supaya
 * payload ringan & render sebagai small banner (bukan large).
 *
 * Urutan sumber:
 *   1. assets/image/Shuffle/*.{jpg,jpeg,png,webp}  (acak)
 *   2. BotConfig.Path[0].Shuffle (object path)     (acak)
 *   3. BotConfig.Path[0].Landscape                  (fallback)
 *   4. assets/image/Lain-landscape1.jpg        (fallback final)
 *
 * @returns {Promise<Buffer|undefined>} JPEG buffer
 */
async function getRandomShuffleThumb() {
  const candidates = []

  // 1. Folder Shuffle
  const shuffleDir = join(process.cwd(), 'assets', 'image', 'Shuffle')
  if (existsSync(shuffleDir)) {
    const files = readdirSync(shuffleDir).filter(f => /\.(jpe?g|png|webp)$/i.test(f))
    for (const f of files) candidates.push(join(shuffleDir, f))
  }

  // 2. Config Path.Shuffle (object)
  const cfgShuffle = BotConfig.Path?.[0]?.Shuffle
  if (cfgShuffle && typeof cfgShuffle === 'object') {
    for (const v of Object.values(cfgShuffle)) {
      if (typeof v === 'string' && v) candidates.push(v)
    }
  }

  // 3. Fallback Landscape
  const landscape = BotConfig.Path?.[0]?.Landscape
  if (typeof landscape === 'string' && landscape) candidates.push(landscape)
  candidates.push('assets/image/Lain-landscape1.jpg')

  // Pilih acak
  const pick = candidates.length > 1
    ? candidates[Math.floor(Math.random() * candidates.length)]
    : candidates[0]

  if (!existsSync(pick)) return undefined

  try {
    const raw = readFileSync(pick)
    // sharp/libvips di proses ANAK (pool): gambar ga naikin RSS main thread.
    return await jalankanSharp('sharp.thumbCover', {
      buffer: raw, width: 256, height: 256, quality: 80
    }, { timeoutMs: 15_000 })
  } catch {
    try {
      return readFileSync(pick)
    } catch {
      return undefined
    }
  }
}

/**
 * Buat objek externalAdReply banner untuk contextInfo (Type 2 — SMALL banner).
 * Patch 9.5-fix-4: renderLargerThumbnail: false (sebelumnya true → banner besar).
 */
function buildExternalAdReply(thumbBuf) {
  const community = BotConfig.Community?.[0]
  const botName = BotConfig.Bot?.Name || 'Bot'
  const webUrl = community?.WebsiteURL
    ? (community.WebsiteURL.startsWith('http') ? community.WebsiteURL : `https://${community.WebsiteURL}`)
    : 'https://whatsapp.com'

  return {
    title: botName,
    body: community?.NewsletterName || 'Official WhatsApp Assistant',
    mediaType: 1,
    thumbnail: thumbBuf || undefined,
    renderLargerThumbnail: false,   // ← PATCH 9.5-fix-4: kecil (sebelumnya true)
    showAdAttribution: true,
    sourceUrl: webUrl
  }
}

// ─── Context per-command (PATCH 9.5-fix-4 — STACK PER-CHAT) ─────────────
// BUG v9.5-fix-2: commandContext Map<chatJid, ctx> → kalau 2 command beruntun
// di chat yang sama sebelum yang pertama selesai, context di-overwrite.
// Quoted reply jadi nyantol ke command lain / chat orang.
//
// FIX 9.5-fix-4: ganti jadi Map<chatJid, Array<ctx>> (STACK). setCommandContext
// push ke stack, getCommandContext peek TOP (latest), clearCommandContext pop
// TOP. Kalau plugin lama selesai duluan, context-nya udah ke-pop.
const commandContext = new Map()
const COMMAND_CTX_TTL = 5 * 60 * 1000

export function setCommandContext(chatJid, { event, text }) {
  if (!chatJid) return
  const stack = commandContext.get(chatJid) || []
  // Bersihkan entry kedaluwarsa dulu
  const now = Date.now()
  const fresh = stack.filter(c => now - c.at < COMMAND_CTX_TTL)
  fresh.push({ event, text: text || '', at: now })
  commandContext.set(chatJid, fresh)
}

export function getCommandContext(chatJid) {
  const stack = commandContext.get(chatJid)
  if (!stack || !stack.length) return null
  const now = Date.now()
  // Pop expired entries dari TOP ke bawah, ambil yang paling baru yang masih valid
  while (stack.length) {
    const top = stack[stack.length - 1]
    if (now - top.at > COMMAND_CTX_TTL) {
      stack.pop()
      continue
    }
    return top
  }
  commandContext.delete(chatJid)
  return null
}

export function clearCommandContext(chatJid) {
  if (!chatJid) return
  const stack = commandContext.get(chatJid)
  if (!stack) return
  stack.pop() // Hanya pop TOP (latest), bukan delete semua
  if (stack.length === 0) commandContext.delete(chatJid)
}

/**
 * Hitung total fitur (command) — pola sama dengan menu.js: trigger yang
 * sama dengan Name plugin. Dynamic import biar gak kena circular import.
 */
export async function getTotalFiturCount() {
  try {
    const { getCommandMap } = await import('../../handler.js')
    const commandMap = getCommandMap()
    let count = 0
    for (const [trigger, plugin] of commandMap.entries()) {
      if (trigger !== plugin.pluginMemek.Name.toLowerCase()) continue
      count++
    }
    return count
  } catch {
    return 0
  }
}

/**
 * Buat fake quoted context
 * @param {string} text - teks yang muncul di quoted bubble
 * @param {string} senderJid - JID pengirim (default 0@s.whatsapp.net)
 * @param {string[]} mentionedJid - JID yang di-mention
 */
export function fakeQuoted(text, senderJid = '0@s.whatsapp.net', mentionedJid = []) {
  return {
    isForwarded: true,
    forwardingScore: 9,
    participant: senderJid,
    quotedMessage: {
      conversation: text
    },
    ...(mentionedJid.length ? { mentionedJid } : {})
  }
}

/**
 * PATCH 9.5 — CASE 4: fake WhatsApp quoted message.
 * Quoted-nya pesan palsu berisi "{totalfitur} {namabot}\n{pesan yg user kirim}".
 *
 * PATCH 9.5-fix-2: pengirim quoted = 0@s.whatsapp.net — persis gaya quoted
 * resmi WhatsApp (nomor 0), bukan nomor bot.
 */
export async function buildFakeAiQuoted(userText, mentions = []) {
  const botName = BotConfig.Bot?.Name || 'Bot'
  const total = await getTotalFiturCount()
  return {
    participant: '0@s.whatsapp.net',
    remoteJid: '0@s.whatsapp.net',
    quotedMessage: {
      conversation: `${total} ${botName}\n${userText || ''}`
    },
    ...(mentions.length ? { mentionedJid: mentions } : {})
  }
}

/**
 * Buat real quoted context dari event (aman kalau event tidak ada → return {})
 * Catatan Patch 9.5-fix-4: function ini tetap SYNC dan GAK lagi inject
 * externalAdReply — thumbnail AdReply sekarang async (shuffle random)
 * yang cuma bisa di-await di case 2 / buildMediaContextInfo.
 * @param {object} event - event pesan masuk
 * @param {string} from - JID chat
 */
export function realQuoted(event, from) {
  if (!event || !event.key || !event.key.id) return {}
  return {
    stanzaId: event.key.id,
    participant: event.key.participant ?? from,
    remoteJid: from,
    quotedMessage: event.message
  }
}

/**
 * Ambil gambar random dari folder Shuffle / config
 */
export function getRandomShuffleImage() {
  const shuffleDir = join(process.cwd(), 'assets', 'image', 'Shuffle')
  if (existsSync(shuffleDir)) {
    const files = readdirSync(shuffleDir).filter(f => /\.(jpe?g|png|webp)$/i.test(f))
    if (files.length > 0) {
      const chosen = files[Math.floor(Math.random() * files.length)]
      return join(shuffleDir, chosen)
    }
  }

  // Fallback dari config
  const shuffleObj = BotConfig.Path?.[0]?.Shuffle
  if (shuffleObj) {
    const paths = Object.values(shuffleObj).filter(Boolean)
    if (paths.length > 0) {
      return paths[Math.floor(Math.random() * paths.length)]
    }
  }

  return BotConfig.Path?.[0]?.Landscape || 'assets/image/Lain-landscape1.jpg'
}

/**
 * Gabungin mentions ke contextInfo (mentions tidak boleh ilang pas redesign)
 */
function withMentions(contextInfo, mentions) {
  if (!mentions?.length) return contextInfo
  const base = (contextInfo && typeof contextInfo === 'object') ? contextInfo : {}
  return { ...base, mentionedJid: [...new Set([...(base.mentionedJid || []), ...mentions])] }
}

/**
 * Kirim pesan dengan reply sesuai DesignType.Reply
 * @param {object} client - zapo client
 * @param {string} from - JID tujuan
 * @param {string|object} content - isi pesan
 * @param {object} event - event pesan masuk
 * @param {string} [text] - teks command user
 * @param {object} [extra] - opsi tambahan: { mentions: [jid] }
 */
export async function reply(client, from, content, event, text = '', extra = {}) {
  const designType = BotConfig.DesignType?.[0]?.Reply ?? 1
  const botName = BotConfig.Bot.Name
  const messageText = typeof content === 'string' ? content : (content.text || content.caption || '')
  const mentions = Array.isArray(extra?.mentions) ? extra.mentions : []

  // ─── Case 1: Plain Quoted Message (Tanpa AdReply Banner / Tanpa Catalog) ───
  if (designType === 1) {
    if (typeof content === 'string') {
      const quoted = withMentions(realQuoted(event, from), mentions)
      return client.message.send(from, {
        __fromDesign: true,
        extendedTextMessage: {
          text: content,
          ...(Object.keys(quoted).length ? { contextInfo: quoted } : {})
        }
      })
    }
    return client.message.send(from, content)
  }

  // ─── Case 2: AdReply Banner (External Ad Banner di atas bubble chat) ───────
  // Patch 9.5-fix-4: thumbnail kecil (renderLargerThumbnail: false) + di-shuffle
  // acak tiap kirim dari folder assets/image/Shuffle.
  if (designType === 2) {
    const thumbBuf = await getRandomShuffleThumb()
    const quoted = realQuoted(event, from)
    const contextInfo = withMentions({
      ...quoted,
      externalAdReply: buildExternalAdReply(thumbBuf)
    }, mentions)

    if (typeof content === 'string') {
      return client.message.send(from, {
        __fromDesign: true,
        extendedTextMessage: {
          text: content,
          contextInfo
        }
      })
    }

    const injected = injectContextInfo(content, contextInfo)
    return client.message.send(from, { ...injected, __fromDesign: true })
  }

  // ─── Case 3: Catalog Message + Shuffle Image ────────────────────────────
  // PATCH 9.5-fix-2: katalog nyantol sebagai REPLY ke pesan user (quote
  // diteruskan ke productMessage — sanitizeCardContext di image.js udah
  // diizinkan bawa field quote) + seller dari owner.json (bukan config).
  if (designType === 3) {
    const shuffleImg = getRandomShuffleImage()
    let ownerNumber = ''
    try {
      const { getOwnerList } = await import('./access.js')
      ownerNumber = getOwnerList().find(o => o.Number)?.Number || ''
    } catch { }
    ownerNumber = String(ownerNumber || BotConfig.Bot?.Number || '').replace(/[^0-9]/g, '')

    if (typeof content === 'string' || content.text) {
      try {
        return await sendCatalog(client, from, {
          businessOwnerJid: ownerNumber ? `${ownerNumber}@s.whatsapp.net` : undefined,
          title: botName,
          description: text ? `Command: ${text}` : `Official Assistant`,
          image: shuffleImg,
          body: messageText,
          footer: botName,
          contextInfo: withMentions(realQuoted(event, from), mentions)
        })
      } catch (err) {
        logWarn(`⚠️ [reply case 3] Gagal sendCatalog, fallback ke normal reply: ${err.message}`)
        return client.message.send(from, {
          __fromDesign: true,
          extendedTextMessage: {
            text: messageText,
            contextInfo: withMentions(realQuoted(event, from), mentions)
          }
        })
      }
    }

    // Jika content berupa object media dll, kirim dengan quoted
    const injected = injectContextInfo(content, withMentions(realQuoted(event, from), mentions))
    return client.message.send(from, { ...injected, __fromDesign: true })
  }

  // ─── Case 4 (PATCH 9.5): Fake WhatsApp Quoted Message ──────────────────────
  // Pesan dibales normal, tapi quoted-nya pesan palsu berisi:
  //   "{totalfitur} {namabot}\n{pesan yg user kirim}"
  if (designType === 4) {
    const fakeCtx = await buildFakeAiQuoted(text || messageText, mentions)

    if (typeof content === 'string') {
      return client.message.send(from, {
        __fromDesign: true,
        extendedTextMessage: {
          text: content,
          contextInfo: fakeCtx
        }
      })
    }

    // Media / object → inject fake quoted context
    const injected = injectContextInfo(content, fakeCtx)
    return client.message.send(from, { ...injected, __fromDesign: true })
  }

  // Default fallback
  return client.message.send(from, typeof content === 'string' ? { extendedTextMessage: { text: content } } : content)
}

/**
 * Build contextInfo buat pesan media/objek sesuai DesignType.Reply aktif
 * (dipakai oleh design wrapper di socket.js biar media juga ikut design)
 * @param {object} event - event pesan masuk (boleh undefined)
 * @param {string} from - JID chat
 * @param {string} [userText] - teks command user (buat case 4)
 */
export async function buildMediaContextInfo(event, from, userText = '') {
  const designType = BotConfig.DesignType?.[0]?.Reply ?? 1
  const quoted = realQuoted(event, from)

  if (designType === 2) {
    // Patch 9.5-fix-4: shuffle thumbnail acak (bukan cache statik _adThumbCache)
    const thumbBuf = await getRandomShuffleThumb()
    return {
      ...quoted,
      externalAdReply: buildExternalAdReply(thumbBuf)
    }
  }

  // PATCH 9.5: design 4 → media juga ikut fake quoted {totalfitur} {namabot}
  if (designType === 4) {
    return buildFakeAiQuoted(userText || detectQuotedUserText(event), [])
  }

  return quoted
}

function detectQuotedUserText(event) {
  const msg = event?.message
  return msg?.conversation ??
    msg?.extendedTextMessage?.text ??
    msg?.imageMessage?.caption ??
    msg?.videoMessage?.caption ?? ''
}

/**
 * Inject contextInfo ke dalam message object
 */
export function injectContextInfo(obj, contextInfo) {
  if (typeof obj !== 'object' || obj === null) return obj
  const cloned = { ...obj }
  for (const key of Object.keys(cloned)) {
    if (typeof cloned[key] === 'object' && cloned[key] !== null && !Buffer.isBuffer(cloned[key])) {
      if (key.endsWith('Message') || key === 'buttonsMessage' || key === 'listMessage' || key === 'interactiveMessage') {
        cloned[key] = {
          ...cloned[key],
          contextInfo: {
            ...(cloned[key].contextInfo || {}),
            ...contextInfo
          }
        }
        return cloned
      }
    }
  }
  return cloned
}

// Patch 9.5-fix-4: _adThumbCache & preload dihapus — thumbnail AdReply sekarang
// di-shuffle acak tiap kirim via getRandomShuffleThumb() (async, lewat pool sharp).
