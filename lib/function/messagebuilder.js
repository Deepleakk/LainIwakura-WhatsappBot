/**
 * messagebuilder.js — Port NIXCODE MessageBuilder V4.7 ke zapo-js
 * (library asli dibuat oleh Nixel untuk Baileys; versi ini diadaptasi
 *  biar jalan di framework zapo-js tanpa Baileys sama sekali)
 *
 * Yang dibawa:
 *  - AIRich        → pesan "AI rich response" ala Meta AI (teks markdown,
 *                    gambar, video, code block, tabel, produk, post, reels,
 *                    source, tip, widget, suggest pill, HTML interaktif via
 *                    addHtml/GenAIaeacdsnwHtmlPrimitive) + live edit via
 *                    sendEdit() (protocolMessage type 14)
 *  - NativeButton  → kartu interactiveMessage + native flow buttons
 *                    (quick_reply / cta_url / cta_copy / cta_call /
 *                     single_select / cta_reminder / address / location)
 *  - NativeCarousel→ carousel multi-kartu (tiap kartu wajib punya media)
 *
 * Adaptasi zapo-js:
 *  - generateWAMessageFromContent → gak perlu, zapo nge-build envelope
 *    sendiri; konten proto mentah di-pass-through lewat client.message.send()
 *  - prepareWAMessageMedia → client.message.upload() + mapping field crypto
 *    (pola yang sama dipake carouselcard.js & catalog.js)
 *  - relayMessage + additionalNodes(biz native_flow) → zapo nempelkan biz
 *    node otomatis buat nativeFlowMessage (dan buat carouselMessage lewat
 *    patch-zapo.js); botForwardedMessage → stanza TEXT lewat patch-zapo.js
 *  - media: URL https → dilempin apa adanya (WA fetch sendiri), Buffer →
 *    diupload ke CDN WA dulu jadi URL
 */

import { META_PROOF } from './meta-proof.js'
import { skorForwardAktif } from '../handler/replytype.js'
import crypto from 'crypto'
import fs from 'fs'
import { resolveMediaHeader } from './mediaheader.js'
import { logWarn } from "../handler/log.js"

// sharp (libvips, puluhan MB) cuma dipake resize() — jangan di-load pas bot boot
let _sharp = null
async function sharpMod() {
  if (!_sharp) _sharp = await (await import('./sharp-limit.js')).sharpTerbatas()
  return _sharp
}

const MB_VERSION = '4.7'

/** Tebak mime gambar dari magic bytes; null kalau tidak dikenali. */
function tebakMimeGambar(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  return null
}

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

class AIRichError extends Error {
  constructor(message, code, meta = {}) {
    super(message)
    this.name = 'AIRichError'
    this.code = code
    Object.assign(this, meta)
  }
}

class ItemNotFoundError extends AIRichError {
  constructor(id, availableIds = []) {
    super(`Item id "${id}" not found${availableIds.length ? ` (available: ${availableIds.join(', ')})` : ' (no items have an id yet)'}`, 'ITEM_NOT_FOUND', { id, availableIds })
    this.name = 'ItemNotFoundError'
  }
}

class DuplicateIdError extends AIRichError {
  constructor(id) {
    super(`Item id "${id}" already exists`, 'DUPLICATE_ID', { id })
    this.name = 'DuplicateIdError'
  }
}

class InvalidTargetError extends AIRichError {
  constructor(message, meta = {}) {
    super(message, 'INVALID_TARGET', meta)
    this.name = 'InvalidTargetError'
  }
}

class ContentValidationError extends AIRichError {
  constructor(message, meta = {}) {
    super(message, 'CONTENT_VALIDATION', meta)
    this.name = 'ContentValidationError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Toolkit
// ─────────────────────────────────────────────────────────────────────────────

const Toolkit = {
  /** Extract [text](url) / citation / latex inline entities dari teks markdown */
  extractIE(text, { extract = true, hyperlink = true, citation = true, latex = true } = {}) {
    if (!extract) {
      return { text, ie: [], inline_entities: [] }
    }

    const createIE = (type, ie) => {
      if (type === 'hyperlink') {
        return {
          key: ie.key,
          metadata: {
            display_name: ie.text,
            is_trusted: ie.is_trusted,
            url: ie.url,
            __typename: 'GenAIInlineLinkItem'
          }
        }
      }
      if (type === 'citation') {
        return {
          key: ie.key,
          metadata: {
            reference_id: ie.reference_id,
            reference_url: ie.url,
            reference_title: ie.url,
            reference_display_name: ie.url,
            sources: [],
            __typename: 'GenAISearchCitationItem'
          }
        }
      }
      if (type === 'latex') {
        return {
          key: ie.key,
          metadata: {
            latex_expression: ie.text,
            latex_image: {
              url: ie.url,
              width: Number(ie.width) || 100,
              height: Number(ie.height) || 100
            },
            font_height: Number(ie.font_height) || 83.333333333333,
            padding: Number(ie.padding) || 15,
            __typename: 'GenAILatexItem'
          }
        }
      }
      return null
    }

    let ie = []
    const inline_entities = []
    let result = ''
    let last = 0
    let citationIndex = 1
    let hyperlinkIndex = 0
    let latexIndex = 0
    const stack = []

    for (let i = 0; i < text.length; i++) {
      if (text[i] === '[' && text[i - 1] !== '\\') {
        stack.push(i)
      } else if (text[i] === ']' && (text[i + 1] === '(' || text[i + 1] === '<')) {
        const start = stack.pop()
        if (start == null) continue

        const open = text[i + 1]
        const close = open === '(' ? ')' : '>'
        const type = open === '(' ? 'link' : 'latex'
        let end = i + 2
        let depth = 1

        while (end < text.length && depth) {
          if (text[end] === open && text[end - 1] !== '\\') depth++
          else if (text[end] === close && text[end - 1] !== '\\') depth--
          end++
        }
        if (depth) continue

        const raw = text.slice(start + 1, i).trim()
        let url = text.slice(i + 2, end - 1).trim()

        let key
        let tag
        let data

        if (type === 'latex') {
          if (!latex) continue
          const [txt = '', width = null, height = null, fontHeight = null, padding = null] = raw.split('|')
          key = `NIXEL_LATEX_${latexIndex++}`
          tag = `{{${key}}}${txt || 'image'}{{/${key}}}`
          data = { type: 'latex', ie: { key, text: txt, url, width, height, font_height: fontHeight, padding } }
        } else if (raw) {
          if (!hyperlink) continue
          const trusted = !url.startsWith('!')
          if (!trusted) url = url.slice(1)
          key = `NIXEL_HYPERLINK_${hyperlinkIndex++}`
          tag = `{{${key}}}${url}{{/${key}}}`
          data = { type: 'hyperlink', ie: { key, text: raw, url, is_trusted: trusted } }
        } else {
          if (!citation) continue
          key = `NIXEL_CITATION_${citationIndex - 1}`
          tag = `{{${key}}}${url}{{/${key}}}`
          data = { type: 'citation', ie: { reference_id: citationIndex++, key, text: '', url } }
        }

        result += text.slice(last, start) + tag
        last = end
        ie.push(data)

        const entity = createIE(data.type, data.ie)
        if (entity) inline_entities.push(entity)

        i = end - 1
      }
    }

    result += text.slice(last)
    return { text: result, ie, inline_entities }
  },

  async resize(buffer, x, y, fit = 'cover') {
    const sharp = await sharpMod()
    return sharp(buffer)
      .resize(x, y, { fit, position: 'center', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer()
  },

  /** Resolve semua promise bersarang secara deep (buat field media async) */
  async waitAllPromises(input) {
    const isPromise = (v) => v && typeof v.then === 'function'
    const isObject = (v) => v && typeof v === 'object'

    const deep = async (v) => {
      if (isPromise(v)) return deep(await v)
      if (Array.isArray(v)) return Promise.all(v.map(deep))
      if (isObject(v)) {
        const entries = await Promise.all(Object.entries(v).map(async ([k, val]) => [k, await deep(val)]))
        return Object.fromEntries(entries)
      }
      return v
    }

    return deep(await input)
  },

  async fetchBuffer(url, options = {}, { silent = true } = {}) {
    try {
      const response = await fetch(url, options)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (silent) return Buffer.alloc(0)
      throw error
    }
  },

  /**
   * Zapified media resolution:
   *  - URL https (bukan WA CDN) → fetch jadi buffer → upload ke CDN WA
   *  - URL WA CDN (mmg.whatsapp.net) → pass-through
   *  - Buffer → upload ke CDN WA
   * Hasilnya selalu URL yang bisa diakses client WA.
   */
  async toWaUrl(client, source, mediaType = 'image') {
    if (!source) return undefined

    const isUrl = (str) => /^https?:\/\/.+/i.test(str)
    const isWAUrl = (str) => /^https?:\/\/[^/]*\.whatsapp\.net\//i.test(str)

    let buffer
    let originalUrl = null
    if (Buffer.isBuffer(source)) {
      buffer = source
    } else if (typeof source === 'string' && isUrl(source)) {
      if (isWAUrl(source)) return source
      originalUrl = source
      buffer = await Toolkit.fetchBuffer(source, {}, { silent: true })
      // fetch gagal → pakai URL aslinya saja (jangan bikin media ilang)
      if (!buffer.length) return originalUrl
    } else if (typeof source === 'string' && fs.existsSync(source)) {
      // path lokal (mis. assets/image/Lain-landscape1.jpg)
      try {
        buffer = fs.readFileSync(source)
      } catch {
        return undefined
      }
    } else {
      return undefined
    }

    // Upload CDN WA → kembalikan URL absolutnya; gagal → fallback URL asli
    try {
      const uploaded = await client.message.upload(buffer, { type: mediaType })
      if (uploaded && typeof uploaded.url === 'string' && uploaded.url.length) {
        return uploaded.url
      }
    } catch (err) {
      logWarn(`⚠️ [messagebuilder] Upload ${mediaType} gagal: ${err.message}`)
    }
    return originalUrl
  },

  stringifyEscaped(obj) {
    return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Base builder
// ─────────────────────────────────────────────────────────────────────────────

class BaseBuilder {
  constructor() {
    this._title = ''
    this._subtitle = ''
    this._body = ''
    this._footer = ''
    this._contextInfo = {}
    this._extraPayload = {}
  }

  setTitle(title) {
    if (typeof title !== 'string') throw new TypeError('Title must be a string')
    this._title = title
    return this
  }

  setSubtitle(subtitle) {
    if (typeof subtitle !== 'string') throw new TypeError('Subtitle must be a string')
    this._subtitle = subtitle
    return this
  }

  setBody(body) {
    if (typeof body !== 'string') throw new TypeError('Body must be a string')
    this._body = body
    return this
  }

  setFooter(footer) {
    if (typeof footer !== 'string') throw new TypeError('Footer must be a string')
    this._footer = footer
    return this
  }

  setContextInfo(obj) {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      throw new TypeError('ContextInfo must be a plain object')
    }
    this._contextInfo = obj
    return this
  }

  addPayload(obj) {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      throw new TypeError('Payload must be a plain object')
    }
    Object.assign(this._extraPayload, obj)
    return this
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// NativeButton — kartu interactiveMessage + native flow buttons
// ─────────────────────────────────────────────────────────────────────────────

class NativeButton extends BaseBuilder {
  #client

  constructor(client) {
    super()
    if (!client) throw new Error('zapo client diperlukan')
    this.#client = client
    this._buttons = []
    this._media = undefined
    this._currentSelectionIndex = -1
    this._currentSectionIndex = -1
    this._params = {}
  }

  /** Upload media (image/document) jadi header kartu. Buffer atau URL. */
  setImage(path, options = {}) {
    if (!path) throw new Error('Url or buffer needed')
    this._media = { kind: 'image', source: path, options }
    return this
  }

  setDocument(path, options = {}) {
    if (!path) throw new Error('Url or buffer needed')
    this._media = { kind: 'document', source: path, options }
    return this
  }

  /** Langsung kasih imageMessage/videoMessage yang udah ke-upload */
  setMedia(obj) {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      throw new TypeError('Media must be a plain object')
    }
    this._media = { kind: 'raw', raw: obj }
    return this
  }

  clearButtons() {
    this._buttons = []
    this._currentSelectionIndex = -1
    this._currentSectionIndex = -1
    return this
  }

  setParams(obj) {
    this._params = obj
    return this
  }

  addButton(name, params) {
    this._buttons.push({
      name,
      buttonParamsJson: typeof params === 'string' ? params : JSON.stringify(params)
    })
    return this
  }

  addSelection(title, options = {}) {
    this._buttons.push({
      name: 'single_select',
      buttonParamsJson: JSON.stringify({ title, sections: [], ...options })
    })
    this._currentSelectionIndex = this._buttons.length - 1
    this._currentSectionIndex = -1
    return this
  }

  makeSection(title = '', highlightLabel = '') {
    if (this._currentSelectionIndex === -1) throw new Error('You need to create a selection first')
    const buttonParams = JSON.parse(this._buttons[this._currentSelectionIndex].buttonParamsJson)
    buttonParams.sections.push({ title, highlight_label: highlightLabel, rows: [] })
    this._currentSectionIndex = buttonParams.sections.length - 1
    this._buttons[this._currentSelectionIndex].buttonParamsJson = JSON.stringify(buttonParams)
    return this
  }

  makeRow(header = '', title = '', description = '', id = '') {
    if (this._currentSelectionIndex === -1 || this._currentSectionIndex === -1) {
      throw new Error('You need to create a selection and a section first')
    }
    const buttonParams = JSON.parse(this._buttons[this._currentSelectionIndex].buttonParamsJson)
    buttonParams.sections[this._currentSectionIndex].rows.push({ header, title, description, id })
    this._buttons[this._currentSelectionIndex].buttonParamsJson = JSON.stringify(buttonParams)
    return this
  }

  /** Tombol quick_reply — id = command yang mau dieksekusi (mis. '.ping') */
  addReply(displayText = '', id = '', options = {}) {
    this._buttons.push({
      name: 'quick_reply',
      buttonParamsJson: JSON.stringify({ display_text: displayText, id, ...options })
    })
    return this
  }

  addCall(displayText = '', phoneNumber = '', options = {}) {
    this._buttons.push({
      name: 'cta_call',
      buttonParamsJson: JSON.stringify({ display_text: displayText, id: phoneNumber, phone_number: phoneNumber, ...options })
    })
    return this
  }

  addReminder(displayText = '', id = '', options = {}) {
    this._buttons.push({
      name: 'cta_reminder',
      buttonParamsJson: JSON.stringify({ display_text: displayText, id, ...options })
    })
    return this
  }

  addCancelReminder(displayText = '', id = '', options = {}) {
    this._buttons.push({
      name: 'cta_cancel_reminder',
      buttonParamsJson: JSON.stringify({ display_text: displayText, id, ...options })
    })
    return this
  }

  addAddress(displayText = '', id = '', options = {}) {
    this._buttons.push({
      name: 'address_message',
      buttonParamsJson: JSON.stringify({ display_text: displayText, id, ...options })
    })
    return this
  }

  addLocation(options = {}) {
    this._buttons.push({ name: 'send_location', buttonParamsJson: JSON.stringify(options) })
    return this
  }

  addUrl(displayText = '', url = '', webviewInteraction = false, options = {}) {
    this._buttons.push({
      name: 'cta_url',
      buttonParamsJson: JSON.stringify({ display_text: displayText, url, webview_interaction: webviewInteraction, merchant_url: url, ...options })
    })
    return this
  }

  addCopy(displayText = '', copyCode = '', options = {}) {
    this._buttons.push({
      name: 'cta_copy',
      buttonParamsJson: JSON.stringify({ display_text: displayText, id: options.id || 'copy_btn', copy_code: copyCode, ...options })
    })
    return this
  }

  async _buildHeader() {
    if (!this._media) return {}

    let header
    if (this._media.kind === 'raw') {
      header = this._media.raw
    } else {
      header = await resolveMediaHeader(this.#client, this._media.kind, this._media.source, this._media.options)
    }

    return { ...header }
  }

  async toCard() {
    const headerMedia = await this._buildHeader()

    return {
      body: { text: this._body },
      footer: { text: this._footer },
      header: {
        title: this._title,
        subtitle: this._subtitle,
        hasMediaAttachment: !!headerMedia,
        ...headerMedia
      },
      nativeFlowMessage: {
        messageParamsJson: JSON.stringify(this._params),
        buttons: this._buttons
      }
    }
  }

  /** Kirim kartu lewat zapo client — biz native_flow node nempel otomatis */
  async send(jid, options = {}) {
    if (this._buttons.length < 1) throw new Error('NativeButton requires at least one button')
    const card = await this.toCard()
    return this.#client.message.send(jid, {
      interactiveMessage: {
        ...card,
        contextInfo: this._contextInfo
      }
    }, options)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// NativeCarousel — carousel multi-kartu
// ─────────────────────────────────────────────────────────────────────────────

class NativeCarousel extends BaseBuilder {
  #client

  constructor(client) {
    super()
    if (!client) throw new Error('zapo client diperlukan')
    this.#client = client
    this._cards = []
  }

  addCard(card) {
    const cards = Array.isArray(card) ? card : [card]
    const baseIndex = this._cards.length

    for (const [index, c] of cards.entries()) {
      const hasRawHeader = !!c?.header?.hasMediaAttachment
      const hasImage = !!(c?.image || c?.media)
      if (!hasRawHeader && !hasImage) {
        throw new Error(`Card [${baseIndex + index}] must include an image or video in header`)
      }
    }

    this._cards.push(...cards)
    return this
  }

  async _buildCard(card) {
    if (card?.header?.hasMediaAttachment) {
      return {
        header: card.header,
        body: { text: card.body || card.text || '' },
        footer: { text: card.footer || this._footer || '' },
        nativeFlowMessage: {
          messageParamsJson: card.nativeFlowMessage?.messageParamsJson || '{}',
          buttons: card.nativeFlowMessage?.buttons || []
        }
      }
    }

    const header = await resolveMediaHeader(this.#client, 'image', card.image || card.media, {})

    return {
      header,
      body: { text: card.body || card.text || '' },
      footer: { text: card.footer || this._footer || '' },
      nativeFlowMessage: {
        messageParamsJson: JSON.stringify(card.params || {}),
        buttons: card.buttons || []
      }
    }
  }

  async send(jid, options = {}) {
    if (!this._cards.length) throw new Error('NativeCarousel requires at least one card')

    const built = await Promise.all(this._cards.map((c) => this._buildCard(c)))
    const valid = built.filter((c) => c.header && c.header.hasMediaAttachment)

    if (valid.length === 0) {
      throw new Error('Semua kartu carousel gagal dibangun (upload media gagal semua)')
    }

    return this.#client.message.send(jid, {
      interactiveMessage: {
        header: { hasMediaAttachment: false },
        body: { text: this._body },
        footer: { text: this._footer },
        contextInfo: this._contextInfo,
        carouselMessage: {
          cards: valid
        }
      }
    }, options)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// AIRich — Meta AI richResponseMessage builder
// ─────────────────────────────────────────────────────────────────────────────

class AIRich extends BaseBuilder {
  #client

  constructor(client, { dynamic = true, unsupportedTypeAlert = true } = {}) {
    super()
    if (!client) throw new Error('zapo client diperlukan')
    this.#client = client
    this._contextInfo = {}
    this._nodes = []
    this._idIndex = new Map()
    this._embeddedScreens = []
    this._fullscreen = false
    // Kartu media "AI" (foto + pemutar audio) yang digabung ke pesan yang SAMA.
    // Isinya hasil uploadRich() — lihat lib/function/richforward.js.
    this._richMediaFiles = []
    this._richMediaCaption = ''
    this._richBotJid = null
    this._unsupportedTypeAlert = !!unsupportedTypeAlert
    this._dynamic = !!dynamic
    this._responseId = crypto.randomUUID()
    this._botResponseId = crypto.randomUUID()
    this._lastMessageKey = null
  }

  /**
   * Tambah kartu media "AI" (SATG foto + pemutar audio) KE PESAN YANG SAMA.
   *
   * Kenapa bisa nyatu: payload richaudio punya `passthrough_payload.jarvis_envelope`
   * di dalam `unifiedResponse.data` — dan `unifiedResponse.data` itu juga tempat
   * `sections` + `embedded_screens` (tabel, produk, video, sheet HTML) tinggal.
   * Jadi keduanya cuma SAUDARA di satu objek JSON: satu richResponseMessage,
   * satu bubble, tanpa pesan kedua.
   *
   * `mediaDetailsMetadataList` di `messageContextInfo.botMetadata` yang bikin
   * klien tahu detail media (crypto-nya) untuk gambar/audio tadi.
   *
   * @param {object} o
   * @param {object[]} [o.files] hasil uploadRich() ({file, alt}); urutan = urutan tampil
   * @param {string} [o.caption] markdown yang menempel di depan kartu media
   * @param {string} [o.botJid] override bot AI (default ikut AIRich)
   */
  setRichMedia({ files = [], caption = '', botJid = null } = {}) {
    this._richMediaFiles = Array.isArray(files) ? files.filter((f) => f?.file?.media) : []
    this._richMediaCaption = typeof caption === 'string' ? caption : ''
    this._richBotJid = botJid || null
    return this
  }

  /**
   * Versi praktis: upload buffer foto/audio lalu gabungkan ke pesan ini.
   * Gaya pemutar audio dipilih dari `gaya` ('v1' kecil / 'v2' kartu podcast).
   */
  async addRichMedia(client, {
    images = [], audios = [], caption = '', botJid = null,
    altFoto = 'Custom Cover', altAudio = 'Audio', gaya
  } = {}) {
    const rm = await import('./richforward.js')
    const stamp = Date.now()
    const files = []
    for (const img of images) {
      const file = await rm.uploadRich(client, img.buffer, {
        jenis: 'image',
        mimetype: img.mimetype || 'image/jpeg',
        sandboxPath: img.sandboxPath || rm.jalurFoto(img.nama || 'cover', stamp)
      })
      files.push({ file, alt: img.alt || altFoto })
    }
    for (const aud of audios) {
      const file = await rm.uploadRich(client, aud.buffer, {
        jenis: 'audio',
        mimetype: aud.mimetype || 'audio/mpeg',
        sandboxPath: aud.sandboxPath || rm.jalurAudio(aud.gaya || gaya || rm.PEMAIN.v1, stamp)
      })
      files.push({ file, alt: aud.alt || altAudio })
    }
    return this.setRichMedia({ files, caption, botJid })
  }

  setResponseId(id) {
    if (typeof id !== 'string') throw new TypeError('ID must be a string')
    this._responseId = id
    return this
  }

  refreshResponseId() {
    this._responseId = crypto.randomUUID()
    return this
  }

  setBotResponseId(id) {
    if (typeof id !== 'string') throw new TypeError('ID must be a string')
    this._botResponseId = id
    return this
  }

  refreshBotResponseId() {
    this._botResponseId = crypto.randomUUID()
    return this
  }

  createAlert(type) {
    if (this._unsupportedTypeAlert) {
      return { messageType: 2, messageText: `[ UNSUPPORTED_TYPE - ${type}]` }
    }
    return undefined
  }

  // ── content builders ──────────────────────────────────────────────────────

  addText(text, { hyperlink = true, citation = true, latex = true, id, replace, insertAt } = {}) {
    if (typeof text !== 'string') throw new TypeError('Text must be a string')

    const { text: extractedText, inline_entities } = Toolkit.extractIE(text, { hyperlink, citation, latex })

    const section = AIRich.newLayout('Single', {
      text: extractedText,
      ...(inline_entities.length && { inline_entities }),
      __typename: 'GenAIMarkdownTextUXPrimitive'
    })

    const submessages = [{ messageType: 2, messageText: text }]

    return this._addContent(section, submessages, { id, replace, insertAt })
  }

  addCode(language, code, { id, replace, insertAt } = {}) {
    if (typeof language !== 'string') throw new TypeError('Language must be a string')
    if (typeof code !== 'string') throw new TypeError('Code must be a string')

    const blocks = AIRich.tokenizeCode(code)

    const section = AIRich.newLayout('Single', {
      code,
      language: language.toUpperCase(),
      code_blocks: blocks,
      __typename: 'GenAICodeUXPrimitive'
    })

    const submessages = [{
      messageType: 5,
      codeMetadata: {
        codeLanguage: language,
        codeBlocks: blocks.map((b) => ({
          highlightType: (typeof AIRich.mapHighlightType === 'function') ? AIRich.mapHighlightType(b.type) : 0,
          codeContent: b.content
        }))
      }
    }]

    return this._addContent(section, submessages, { id, replace, insertAt })
  }

  addTable(table, { id, replace, insertAt } = {}) {
    if (!Array.isArray(table) || !table.length) throw new TypeError('Table must be a non-empty 2D array')

    const rows = table.map((r, ri) => ({
      is_header: ri === 0,
      cells: r.map((c) => String(c ?? ''))
    }))

    const section = AIRich.newLayout('Single', {
      rows,
      has_header_row: true,
      __typename: 'GenATableUXPrimitive'
    })

    const submessages = [{
      messageType: 4,
      tableMetadata: {
        rows: table.map((r, ri) => ({
          items: r.map((c) => String(c ?? '')),
          isHeading: ri === 0
        }))
      }
    }]

    return this._addContent(section, submessages, { id, replace, insertAt })
  }

  addHtml(payload, { text, trustedSources = ['hirara.dev'], id, replace, insertAt } = {}) {
    if (typeof payload !== 'string' || !payload.trim()) {
      throw new TypeError('HTML payload must be a non-empty string')
    }

    const sources = Array.isArray(trustedSources)
      ? trustedSources.map(String)
      : [String(trustedSources)]

    const section = AIRich.newLayout('Single', {
      __typename: 'GenAIaeacdsnwHtmlPrimitive',
      payload,
      trusted_sources: sources
    })

    const submessages = text ? [{ messageType: 2, messageText: String(text) }] : undefined

    return this._addContent(section, submessages, { id, replace, insertAt })
  }

  /**
   * Kartu "GenAI Imagine" foto (IMAGE). `mime_type` WAJIB cocok dengan isi URL —
   * dulu selalu ditulis 'image/png' padahal file-nya JPEG, dan klien tidak
   * menampilkan kartunya. Sekarang mime ditebak dari buffer (magic bytes) atau
   * ekstensi URL, dan `width`/`height`/`fileLength` ikut dikirim kalau ada.
   */
  addImage(imageUrl, { width, height, mimeType, fileLength, status = 'READY', updateText, id, replace, insertAt } = {}) {
    const isUrl = (v) => typeof v === 'string' && /^https?:\/\//.test(v)
    const valid = typeof imageUrl === 'string' || Buffer.isBuffer(imageUrl) ||
      (Array.isArray(imageUrl) && imageUrl.every((v) => typeof v === 'string' || Buffer.isBuffer(v)))
    if (!valid) throw new TypeError('imageUrl must be string | buffer | array of string/buffer')

    const sources = Array.isArray(imageUrl) ? imageUrl : [imageUrl]

    // URL http(s) dipakai APA ADANYA (kartu Imagine ambil media dari URL publik
    // plain; CDN WA terenkripsi tidak bisa dipakai). Buffer/path tetap di-upload.
    const list = sources.map((v) => (typeof v === 'string' && /^https?:\/\//i.test(v))
      ? Promise.resolve(v)
      : Toolkit.toWaUrl(this.#client, v, 'image'))

    const tebakMime = (v, url) => {
      if (mimeType) return mimeType
      const dariBuffer = tebakMimeGambar(v)
      if (dariBuffer) return dariBuffer
      const ekstensi = String(url ?? '').toLowerCase().split('?')[0].split('.').pop()
      if (ekstensi === 'jpg' || ekstensi === 'jpeg') return 'image/jpeg'
      if (ekstensi === 'png') return 'image/png'
      if (ekstensi === 'webp') return 'image/webp'
      if (ekstensi === 'gif') return 'image/gif'
      return 'image/jpeg'
    }

    const sections = list.map((urlPromise, index) =>
      Toolkit.waitAllPromises(urlPromise).then((url) => {
        const sumber = sources[index] ?? sources[0]
        const media = { url, mime_type: tebakMime(sumber, url) }
        if (Number(width) > 0) media.width = Number(width)
        if (Number(height) > 0) media.height = Number(height)
        const panjang = Number(fileLength) || (Buffer.isBuffer(sumber) ? sumber.length : 0)
        if (panjang > 0) media.file_length = panjang
        return AIRich.newLayout('Single', {
          media,
          imagine_type: 'IMAGE',
          status: { status, update_text: updateText },
          __typename: 'GenAIImaginePrimitive'
        })
      })
    )

    const submessage = Toolkit.waitAllPromises(list[0]).then((url) => ({
      messageType: 1,
      gridImageMetadata: {
        gridImageUrl: { imagePreviewUrl: url },
        imageUrls: list.map((u) => ({ imagePreviewUrl: u }))
      }
    }))

    if (id && sections.length !== 1) {
      throw new Error('Cannot assign one id to multiple image sections')
    }

    return this._addContent(sections, submessage, { id, replace, insertAt })
  }

  /**
   * Kartu "GenAI Imagine" (ANIMATE). `videoUrl` boleh null HANYA untuk status
   * GENERATING — pola yang terbukti di bot lain: kirim kartu GENERATING dulu
   * (tanpa media), upload video ke URL PUBLIK plain, lalu `sendEdit` kartu yang
   * sama jadi READY sambil bawa `media.url`. URL CDN WA TIDAK bisa dipakai
   * untuk kartu ini (client fetchnya sebagai media publik biasa).
   *
   * @param {string|null} videoUrl
   * @param {{status?: string, estimatedTime?: number, thumbnail?: Buffer|string,
   *          mimeType?: string, id?: string, replace?: any, insertAt?: any}} [opts]
   */
  addVideo(videoUrl, { status = 'READY', estimatedTime, thumbnail, mimeType = 'video/mp4', id, replace, insertAt } = {}) {
    const isUrl = (v) => typeof v === 'string' && /^https?:\/\//.test(v)
    if (videoUrl === null || videoUrl === undefined) {
      if (String(status).toUpperCase() === 'READY') throw new TypeError('videoUrl wajib untuk status READY')
    } else if (!isUrl(videoUrl)) {
      throw new TypeError('videoUrl must be a URL string')
    }

    // PENTING: URL di sini dipakai APA ADANYA, jangan lewat Toolkit.toWaUrl.
    // toWaUrl() fetch URL publik lalu UPLOAD ULANG ke CDN WA → URL publik
    // (catbox) ketimpa URL terenkripsi mmg.whatsapp.net, dan kartu
    // GenAIImaginePrimitive TIDAK bisa memutar media dari URL CDN WA
    // (pola bot referensi: mediaUrl = hasil upload publik plain, dipakai
    // langsung sebagai media.url). Buffer tetap didukung untuk pemanggil lama.
    const url = videoUrl == null
      ? null
      : (Buffer.isBuffer(videoUrl) ? Toolkit.toWaUrl(this.#client, videoUrl, 'video') : Promise.resolve(videoUrl))

    const thumbBase64 = thumbnail
      ? (async () => {
          try {
            const buf = typeof thumbnail === 'string' ? await Toolkit.fetchBuffer(thumbnail) : thumbnail
            if (!buf || !buf.length) return undefined
            const png = await Toolkit.resize(buf, 300, 300)
            return png.toString('base64')
          } catch {
            return undefined
          }
        })()
      : Promise.resolve(undefined)

    const section = url
      ? Toolkit.waitAllPromises(url).then((resolvedUrl) =>
          AIRich.newLayout('Single', {
            media: { url: resolvedUrl, mime_type: mimeType },
            imagine_type: 'ANIMATE',
            status: { status, estimated_time: estimatedTime },
            thumbnail_base64: thumbBase64,
            __typename: 'GenAIImaginePrimitive'
          })
        )
      : Promise.resolve(AIRich.newLayout('Single', {
          imagine_type: 'ANIMATE',
          status: { status, estimated_time: estimatedTime },
          __typename: 'GenAIImaginePrimitive'
        }))

    const submessage = this.createAlert('GenAIImaginePrimitive (ANIMATE)')

    return this._addContent(section, submessage, { id, replace, insertAt })
  }

    addPost(data = {}, { id, replace, insertAt } = {}) {
    const posts = Array.isArray(data) ? data : [data]

    const primitives = posts.map((p) => ({
      title: p.title ?? '',
      subtitle: p.subtitle ?? '',
      username: p.username ?? '',
      profile_picture_url: Toolkit.toWaUrl(this.#client, p.profile_picture_url ?? p.profile_url ?? p.profile, 'image'),
      is_verified: !!(p.is_verified || p.verified),
      thumbnail_url: Toolkit.toWaUrl(this.#client, p.thumbnail_url ?? p.thumbnail, 'image'),
      overlay_action_url: p.url ?? '',
      source_app: p.source_app ?? '',
      __typename: 'GenAIPostItemCardPrimitive'
    }))

    const section = AIRich.newLayout(Array.isArray(data) ? 'HScroll' : 'Single', Array.isArray(data) ? primitives : primitives[0])
    const submessage = this.createAlert('GenAIPostItemCardPrimitive')

    return this._addContent(section, submessage, { id, replace, insertAt })
  }

  addReels(reelsItems = [], { id, replace, insertAt } = {}) {
    const items = Array.isArray(reelsItems) ? reelsItems : [reelsItems]

    const reels = items.map((item) => ({
      reels_url: item.videoUrl ?? item.url ?? '',
      thumbnail_url: Toolkit.toWaUrl(this.#client, item.thumbnailUrl ?? item.thumbnail, 'image'),
      creator: item.username ?? item.title ?? '',
      avatar_url: Toolkit.toWaUrl(this.#client, item.profileIconUrl ?? item.profile_url ?? item.profile, 'image'),
      reels_title: item.reels_title ?? item.title ?? '',
      likes_count: item.likes_count ?? item.like ?? 0,
      shares_count: item.shares_count ?? item.share ?? 0,
      view_count: item.view_count ?? item.view ?? 0,
      reel_source: item.reel_source ?? item.source ?? 'IG',
      is_verified: !!(item.is_verified || item.verified),
      __typename: 'GenAIReelPrimitive'
    }))

    const section = AIRich.newLayout('HScroll', reels)

    const submessages = [{
      messageType: 9,
      contentItemsMetadata: {
        contentType: 1,
        itemsMetadata: reels.map((item) => ({
          reelItem: {
            title: item.creator ?? '',
            profileIconUrl: item.avatar_url,
            thumbnailUrl: item.thumbnail_url,
            videoUrl: item.reels_url
          }
        }))
      }
    }]

    return this._addContent(section, submessages, { id, replace, insertAt })
  }

  addSource(sources = [], { id, replace, insertAt } = {}) {
    if (!Array.isArray(sources)) throw new TypeError('Sources must be an array')

    const normalized = sources.map((source) => {
      if (Array.isArray(source)) {
        const [icon, url, title, subtitle] = source
        return { icon, url, title, subtitle }
      }
      return {
        icon: source.favicon ?? source.icon ?? '',
        url: source.url ?? '',
        title: source.title ?? '',
        subtitle: source.subtitle ?? ''
      }
    })

    const source = normalized.map(({ icon, url, title, subtitle }) => ({
      source_type: 'THIRD_PARTY',
      source_display_name: title,
      source_subtitle: subtitle,
      source_url: url,
      favicon: {
        url: Toolkit.toWaUrl(this.#client, icon, 'image'),
        mime_type: 'image/jpeg',
        width: 16,
        height: 16
      }
    }))

    const submessage = this.createAlert('GenAISearchResultPrimitive')
    const section = AIRich.newLayout('Single', { sources: source, __typename: 'GenAISearchResultPrimitive' })

    return this._addContent(section, submessage, { id, replace, insertAt })
  }

  addTip(text, { id, replace, insertAt } = {}) {
    const section = AIRich.newLayout('Single', {
      text,
      __typename: 'GenAIMetadataTextPrimitive'
    })
    const submessage = { messageType: 2, messageText: text }
    return this._addContent(section, submessage, { id, replace, insertAt })
  }

  addMetadata(text, { id, replace, insertAt } = {}) {
    const section = AIRich.newLayout('Single', {
      text,
      __typename: 'GenAIMetadataTextPrimitive'
    })
    return this._addContent(section, undefined, { id, replace, insertAt })
  }

  /** Suggestion pill — tampil di bawah pesan, bisa dipencet buat reply */
  addSuggest(suggestion, { scroll = true, id, replace, insertAt } = {}) {
    const arr = Array.isArray(suggestion) ? suggestion : [suggestion]
    if (!arr.length || !arr.every((v) => typeof v === 'string')) {
      throw new TypeError('Suggestion must be a string or array of strings')
    }

    const suggest = arr.map((text) => ({
      prompt_text: text,
      prompt_type: 'SUGGESTED_PROMPT',
      __typename: 'GenAIFollowUpSuggestionPillPrimitive'
    }))

    const type = suggest.length === 1 ? 'Single' : scroll ? 'HScroll' : 'ActionRow'
    const section = AIRich.newLayout(type, type === 'Single' ? suggest[0] : suggest, {
      __typename: 'GenAIUnifiedResponseSection'
    })

    const submessage = this.createAlert('GenAIFollowUpSuggestionPillPrimitive')

    return this._addContent(section, submessage, { id, replace, insertAt })
  }


  /**
   * Native HTML Sheet (FOAIDNixelButtonSheets di dalam embedded_screens)
   * Memunculkan tombol 'See details' bawaan WA, yang bila diklik membuka
   * native in-app sheet berisi HTML interaktif (seperti game TicTacToe, Dino, Profil).
   * Opsi `height` (mis. 'full') dimasukin ke JSON screen + container sheet
   * biar sheet kebuka setinggi mungkin — field ini ga didokumentasikan WA,
   * jadi klien boleh ignore; dipakai kalau ada client yang baca.
   */
  addNative(title, payload, { tabHeader = 'Details', url = 'https://nixel.dev', trustedSources = ['nixel.dev'], height, fullscreen = false } = {}) {
    const h = height ? String(height) : undefined
    if (fullscreen) this._fullscreen = true
    const screen = {
      title: title || 'Preview',
      secondary_screen_id: crypto.randomUUID(),
      ...(h ? { height: h, sheet_height: h, presentation: h } : {}),
      content: [
        {
          __typename: 'FOAIDNixelButtonSheets',
          ...(h ? { height: h, sheet_height: h, presentation: h } : {}),
          tabs: [
            {
              id: 'tab_' + this._embeddedScreens.length,
              tab_header: tabHeader,
              ...(h ? { height: h } : {}),
              sections: [
                {
                  __typename: 'GenAIUnifiedResponseSection',
                  view_model: {
                    __typename: 'GenAISingleLayoutViewModel',
                    primitive: {
                      __typename: 'GenAIaeacdsnwHtmlPrimitive',
                      payload,
                      url,
                      trusted_sources: trustedSources
                    }
                  }
                }
              ],
              step_entries: []
            }
          ]
        }
      ]
    }
    this._embeddedScreens.push(screen)
    return this
  }

  /** Tambah section mentah (layout dari AIRich.newLayout / .items) */
  addSection(section, options = {}) {
    return this._addContent(section, undefined, options)
  }

  delete(target) {
    const { index } = this._resolveNodeIndex(target)
    const [oldNode] = this._nodes.splice(index, 1)
    this._unregisterId(oldNode)
    return this
  }

  get items() {
    return this._nodes.map((node) => node.section).filter(Boolean)
  }

  hasId(id) {
    return typeof id === 'string' && this._idIndex.has(id)
  }

  getIds() {
    return [...this._idIndex.keys()]
  }

  // ── build / send ──────────────────────────────────────────────────────────

  async build(jid, { forwarded = true, notification = false, includesUnifiedResponse = true, includesSubmessages = true, quoted, quotedParticipant, ...options } = {}) {
    // skor forward ikut tipe reply aktif (type 2 → 999 "diteruskan berkali-kali")
    const forward = forwarded
      ? {
          forwardingScore: skorForwardAktif(),
          isForwarded: true,
          // fullscreen mode (ada embedded_screens + tile "See details"): pakai botJid 0@bot
          // sesuai payload fullscreen yang terbukti kebuka full screen
          forwardedAiBotMessageInfo: {
            botJid: this._richBotJid
              || (this._fullscreen && this._embeddedScreens.length ? '0@bot' : '867051314767696@bot')
          },
          forwardOrigin: 4
        }
      : {}

    const notif = notification
      ? {
          sessionTransparencyMetadata: {
            disclaimerText: 'MessageBuilder',
            hcaId: `hca_${Date.now()}`,
            sessionTransparencyType: 1
          }
        }
      : {}

    const qObj = quoted
      ? {
          stanzaId: quoted?.key?.id || quoted?.id,
          participant: quotedParticipant || quoted?.key?.participant || quoted?.participant || quoted?.key?.remoteJid,
          quotedType: 0,
          quotedMessage: quoted?.message ?? quoted
        }
      : {}

    // Fullscreen mode: kalau ada embedded_screens + flag fullscreen, tambah tile
    // GenAIBotProgressStatusPrimitive (clickable "See details") di sections —
    // tile inilah yang membuka embedded screen FULL SCREEN (bukan half sheet).
    const fullscreenMode = this._fullscreen && this._embeddedScreens.length > 0
    const fsTile = fullscreenMode
      ? [AIRich.newLayout('Single', {
          __typename: 'GenAIBotProgressStatusPrimitive',
          // Label tile sheet. Dulu `${title}:*See details*` → teks "*See details*"
          // ikut tampil mentah di chat (jelek). Sekarang cukup judulnya saja;
          // sifat "bisa diklik untuk buka sheet" tetap dari __typename ini.
          title: this._title || 'Buka Detail',
          is_in_progress: true
        }, { __typename: 'GenAIUnifiedResponseSection' })]
      : []

    const sections = this._footer
      ? [
          ...fsTile,
          ...(await Toolkit.waitAllPromises(this._nodes.map((n) => n.section).filter(Boolean))),
          AIRich.newLayout('Single', { text: this._footer, __typename: 'GenAIMetadataTextPrimitive' })
        ]
      : [...fsTile, ...(await Toolkit.waitAllPromises(this._nodes.map((n) => n.section).filter(Boolean)))]

    const submessages = (await Toolkit.waitAllPromises(this._nodes.map((n) => n.submessage).filter(Boolean))).filter(Boolean)

    if (this._dynamic) {
      this.refreshResponseId()
      this.refreshBotResponseId()
    }

    // ── GABUNG kartu media AI (foto + pemutar audio) ke pesan yang SAMA ──────
    // Envelope ditaruh di `passthrough_payload` (saudara `sections` di dalam
    // unifiedResponse yang sama), dan daftar detail medianya di botMetadata.
    // Hasilnya: SATU bubble berisi tabel/produk/video/sheet + foto + player.
    let passthrough = null
    let mediaDetails = null
    if (this._richMediaFiles.length) {
      const rm = await import('./richforward.js')
      const daftar = this._richMediaFiles
      let displayText = this._richMediaCaption || ''
      for (const f of daftar) displayText += `\n\n![${f.alt}](${f.file.path})`
      passthrough = {
        __typename: 'iEnzCommandTestAuthJobFetch',
        envelope_schema_version: '1',
        jarvis_envelope: rm.buildEnvelope(daftar.map((f) => f.file), displayText)
      }
      mediaDetails = daftar.map((f) => ({
        id: f.file.id,
        highResMedia: f.file.media,
        previewMedia: f.file.media
      }))
    }

    return {
      messageContextInfo: {
        deviceListMetadata: {},
        deviceListMetadataVersion: 2,
        // messageSecret wajib ada di payload AI yang membawa media
        // (payload richaudio yang terbukti render selalu punya ini)
        ...(mediaDetails ? { messageSecret: crypto.randomBytes(32) } : {}),
        botMetadata: {
          messageDisclaimerText: this._title,
          ...(fullscreenMode ? { richResponseSourcesMetadata: {} } : {}),
          ...notif,
          verificationMetadata: AIRich.generateVerificationMetadata(),
          botResponseId: this._botResponseId,
          ...(mediaDetails ? { unifiedResponseMutation: { mediaDetailsMetadataList: mediaDetails } } : {})
        }
      },
      ...this._extraPayload,
      botForwardedMessage: {
        message: {
          richResponseMessage: {
            messageType: 1,
            submessages: includesSubmessages ? submessages : [],
            unifiedResponse: {
              data: includesUnifiedResponse
                ? Buffer.from(Toolkit.stringifyEscaped({
                    response_id: this._responseId,
                    sections,
                    ...(this._embeddedScreens.length && { embedded_screens: this._embeddedScreens }),
                    ...(passthrough && { passthrough_payload: passthrough })
                  })).toString('base64')
                : ''
            },
            contextInfo: {
              ...forward,
              ...qObj,
              ...this._contextInfo
            }
          }
        }
      }
    }
  }

  /**
   * Kirim pesan AIRich. bypassDownload → langsung di-edit sekali setelah
   * terkirim (pola MessageBuilder asli biar client render versi final).
   */
  async send(jid, { bypassDownload = true, forwarded = true, notification = false, includesUnifiedResponse = true, includesSubmessages = true, quoted, quotedParticipant, ...options } = {}) {
    const content = await this.build(jid, {
      forwarded,
      notification,
      includesUnifiedResponse,
      includesSubmessages,
      quoted,
      quotedParticipant
    })

    const result = await this.#client.message.send(jid, content, options)

    if (includesUnifiedResponse && bypassDownload) {
      try {
        // zapo send() balikin { id, attempts, ackNode, ack } — id = stanza id
        const sentId = result?.id ?? result?.key?.id
        if (sentId) {
          await this.sendEdit(jid, sentId, { msg: content, ...options })
        }
      } catch (err) {
        logWarn(`⚠️ [messagebuilder] sendEdit gagal (pesan tetap terkirim): ${err.message}`)
      }
    }

    this._lastMessageKey = { remoteJid: jid, id: result?.id ?? result?.key?.id ?? null, fromMe: true }
    return result
  }

  /** Edit pesan AIRich yang udah terkirim (protocolMessage type 14) */
  async sendEdit(jid, id, { msg, ...options } = {}) {
    if (!jid) throw new Error('JID is required')
    if (!id) throw new Error('Message id is required')

    const editedMessage = msg?.botForwardedMessage
      ? msg
      : (msg ?? await this.build(jid, options))

    return this.#client.message.send(jid, {
      botForwardedMessage: {
        message: {
          protocolMessage: {
            key: {
              remoteJid: jid,
              fromMe: true,
              id
            },
            type: 14,
            editedMessage
          }
        }
      }
    }, options)
  }

  // ── internals ─────────────────────────────────────────────────────────────

  _addContent(section, submessage, { id, replace, insertAt } = {}) {
    const hasReplace = replace !== undefined && replace !== null && replace !== ''
    const hasInsertAt = insertAt !== undefined && insertAt !== null && insertAt !== ''

    if (hasReplace && hasInsertAt) {
      throw new ContentValidationError('replace and insertAt cannot be used together')
    }

    const sections = (section === undefined || section === null)
      ? []
      : (Array.isArray(section) ? section : [section])

    const submessages = (submessage === undefined || submessage === null)
      ? []
      : (Array.isArray(submessage) ? submessage : [submessage])

    if (!sections.length) {
      throw new ContentValidationError('At least one section is required')
    }

    if (id !== undefined && id !== null && id !== '' && sections.length !== 1) {
      throw new ContentValidationError('One id can only be assigned to one node')
    }

    if (submessages.length && submessages.length !== sections.length && submessages.length !== 1) {
      throw new ContentValidationError('Section and submessage count must match')
    }

    const paired = sections.map((_, index) => {
      if (!submessages.length) return undefined
      return submessages.length === 1 ? submessages[0] : submessages[index]
    })

    if (id && this._idIndex.has(id) && !(hasReplace && this._resolveTarget(replace)?.id === id)) {
      throw new DuplicateIdError(id)
    }

    const newNodes = sections.map((currentSection, index) => ({
      id: index === 0 ? id : null,
      section: currentSection,
      submessage: paired[index]
    }))

    if (hasReplace) {
      const target = this._resolveNodeIndex(replace)
      const oldNode = this._nodes[target.index]
      const newNode = newNodes[0]
      if (!newNode.id && oldNode?.id) newNode.id = oldNode.id
      this._unregisterId(oldNode)
      this._nodes.splice(target.index, 1, newNode)
      if (newNode.id) this._idIndex.set(newNode.id, newNode)
      return this
    }

    if (hasInsertAt) {
      const target = this._resolveNodeIndex(insertAt)
      const insertIndex = target.offset < 0 ? target.index : target.index + 1
      this._nodes.splice(insertIndex, 0, ...newNodes)
      for (const node of newNodes) {
        if (node.id) this._idIndex.set(node.id, node)
      }
      return this
    }

    this._nodes.push(...newNodes)
    for (const node of newNodes) {
      if (node.id) this._idIndex.set(node.id, node)
    }
    return this
  }

  _resolveTarget(target) {
    if (Array.isArray(target)) {
      if (target.length < 1 || target.length > 2) {
        throw new ContentValidationError('Target must be id or [id, offset]')
      }
      const [id, offset = 0] = target
      return { id, offset }
    }
    return { id: target, offset: 0 }
  }

  _resolveNodeIndex(target) {
    const { id, offset } = this._resolveTarget(target)
    const index = this._nodes.findIndex((node) => node.id === id)
    if (index === -1) throw new ItemNotFoundError(id, this.getIds())
    return { index, offset }
  }

  _unregisterId(node) {
    if (node?.id && this._idIndex.get(node.id) === node) {
      this._idIndex.delete(node.id)
    }
  }

  // ── statics ───────────────────────────────────────────────────────────────

  static newLayout(name, data, extra = {}) {
    return {
      ...extra,
      view_model: {
        [Array.isArray(data) ? 'primitives' : 'primitive']: data,
        __typename: `GenAI${name}LayoutViewModel`
      }
    }
  }

  static generateVerificationMetadata() {
    // Pakai PROOF ASLI (payload klien resmi) — signature RANDOM tidak membuat
    // media dianggap terverifikasi, akibatnya THUMBNAIL kartu tidak dirender.
    // Sumber tunggal: lib/function/meta-proof.js
    // DEFAULT = signature acak (perilaku lama yang TERBUKTI dirender).
    // Mengganti ke proof META asli terbukti membuat sebagian pesan rich DITOLAK klien
    // ("You received a message but your version of WhatsApp doesn't support it").
    // Nyalakan lagi dengan AIRICH_USE_META_PROOF=1 kalau memang mau diuji.
    if (process.env.AIRICH_USE_META_PROOF === '1' && META_PROOF?.signature) {
      return { proofs: [{ ...META_PROOF }] }
    }

    const signatureMaterial = Buffer.from(`NIXEL.MessageBuilderV${MB_VERSION}-VerificationSignature.Metadata`)
    const certificateMaterial = Buffer.from(`NIXEL.MessageBuilderV${MB_VERSION}-CertificateChain.Metadata`)

    const signature = Buffer.concat([signatureMaterial, crypto.randomBytes(64 - signatureMaterial.length)]).toString('base64')
    const certificateChain = [
      Buffer.concat([certificateMaterial, crypto.randomBytes(684 - certificateMaterial.length)]).toString('base64'),
      Buffer.concat([certificateMaterial, crypto.randomBytes(892 - certificateMaterial.length)]).toString('base64')
    ]

    return {
      proofs: [
        {
          version: 1,
          useCase: 1,
          signature,
          certificateChain
        }
      ]
    }
  }

  /**
   * Map tipe token hasil tokenizeCode → enum proto
   * AIRichResponseCodeHighlightType (0 DEFAULT, 1 KEYWORD, 2 METHOD,
   * 3 STRING, 4 NUMBER, 5 COMMENT).
   */
  static mapHighlightType(type = 'DEFAULT') {
    const HIGHLIGHT = { DEFAULT: 0, KEYWORD: 1, METHOD: 2, STR: 3, NUMBER: 4, COMMENT: 5 }
    return HIGHLIGHT[type] ?? 0
  }

  /**
   * Segmentasi kode buat codeblock — hasil WAJIB concat balik == kode asli
   * (segmen sebelah-sebelahan yang sama tipenya di-merge).
   * Tipe: DEFAULT | KEYWORD | METHOD | STR | NUMBER | COMMENT
   */
  static tokenizeCode(code) {
    const keywords = new Set([
      'break', 'case', 'catch', 'continue', 'debugger', 'delete', 'do', 'else', 'finally', 'for',
      'function', 'if', 'in', 'instanceof', 'new', 'return', 'switch', 'this', 'throw', 'try',
      'typeof', 'var', 'void', 'while', 'with', 'true', 'false', 'null', 'const', 'let', 'class',
      'import', 'export', 'from', 'async', 'await', 'of', 'extends', 'static', 'undefined'
    ])

    const pattern = new RegExp(
      [
        '\\/\\*[\\s\\S]*?\\*\\/',                               // 1. block comment
        '//[^\\n]*',                                             // 2. line comment
        "([\"'`])(?:\\\\[\\s\\S]|(?!\\1)[^\\\\])*\\1",           // 3. string (dq/sq/backtick)
        '\\b\\d+(?:\\.\\d+)?\\b',                                // 4. number
        '\\b[A-Za-z_$][\\w$]*\\b'                                // 5. identifier/keyword
      ].join('|'),
      'g'
    )

    const segments = []
    const push = (content, type) => {
      if (!content) return
      const prev = segments[segments.length - 1]
      if (prev && prev.type === type) prev.content += content
      else segments.push({ content, type })
    }

    let last = 0
    let m
    while ((m = pattern.exec(code)) !== null) {
      if (m.index > last) push(code.slice(last, m.index), 'DEFAULT')
      const tok = m[0]
      let type = 'DEFAULT'
      if (tok.startsWith('//') || tok.startsWith('/*')) type = 'COMMENT'
      else if (tok[0] === '"' || tok[0] === "'" || tok[0] === '`') type = 'STR'
      else if (/^\d/.test(tok)) type = 'NUMBER'
      else if (keywords.has(tok)) type = 'KEYWORD'
      else {
        // ident langsung setelah titik = method call (titik & spasi tetep DEFAULT)
        type = code[m.index - 1] === '.' ? 'METHOD' : 'DEFAULT'
      }
      push(tok, type)
      last = pattern.lastIndex
    }
    if (last < code.length) push(code.slice(last), 'DEFAULT')

    // jaminan: concat segmen HARUS identik sama kode asli
    if (segments.map((x) => x.content).join('') !== code) {
      throw new ContentValidationError('tokenizeCode lossy — segmen ga concat balik ke kode asli')
    }
    return segments
  }
}

export { AIRich, NativeButton, NativeCarousel, Toolkit, AIRichError, ItemNotFoundError, DuplicateIdError, InvalidTargetError, ContentValidationError }
export default { AIRich, NativeButton, NativeCarousel, Toolkit }
