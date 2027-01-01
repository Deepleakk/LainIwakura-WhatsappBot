/**
 * helper.js — pembungkus proto WhatsApp yang BELUM punya typed builder di zapo-js
 *
 * Semua isi chat di WA cuma satu wadah `proto.Message` (±95 field, satu keisi
 * per pesan). Nama field = tipe pesannya. File ini nyediain builder kecil yang
 * balikin object literal siap-kirim lewat `client.message.send(jid, obj)`.
 *
 * Field tiap proto diverifikasi langsung dari WAProto (WAProto/index.js milik
 * WhiskeySockets/Baileys) — bukan tebakan. Yang memang polos wrapper (cuma
 * bawa .message) tetep dibungkus biar pemakaiannya seragam.
 *
 * Pakai:
 *   import { Proto } from './function/helper.js'
 *   await client.message.send(jid, Proto.carousel({ cards:[...] }))
 *   — atau lewat extender: client.proto.carousel({...})
 */

import { proto } from 'zapo-js'

const P = proto

// ── enum AI rich response (AIRichResponseMessageType) ────────────────────────
export const AI_RICH = Object.freeze({
    UNKNOWN: 0,
    GRID_IMAGE: 1,
    TEXT: 2,
    INLINE_IMAGE: 3,
    TABLE: 4,
    CODE: 5,
    DYNAMIC: 6,
    MAP: 7,
    LATEX: 8,
    CONTENT_ITEMS: 9,
})

// contentType di AIRichResponseContentItemsMetadata
export const AI_CONTENT_ITEM = Object.freeze({ DEFAULT: 0, CAROUSEL: 1 })

// imageSourceType di ImageMessage
export const IMAGE_SOURCE = Object.freeze({
    USER_IMAGE: 0,
    AI_GENERATED: 1,
    AI_MODIFIED: 2,
    RASTERIZED_TEXT_STATUS: 3,
})

// StatusAttribution.type
export const STATUS_ATTR = Object.freeze({
    UNKNOWN: 0,
    RESHARE: 1,
    EXTERNAL_SHARE: 2,
    MUSIC: 3,
    STATUS_MENTION: 4,
    GROUP_STATUS: 5,
    RL_ATTRIBUTION: 6,
    AI_CREATED: 7,
    LAYOUTS: 8,
})

// carouselCardType di InteractiveMessage.CarouselMessage
export const CAROUSEL_CARD = Object.freeze({
    UNKNOWN: 0,
    HSCROLL_CARDS: 1,
    ALBUM_IMAGE: 2,
})

// ── pembungkus proto ─────────────────────────────────────────────────────────
export const Proto = Object.freeze({

    /**
     * deviceSentMessage — penanda "dikirim dari perangkat lain".
     * Wrapper: isi asli ada di `.message`. `phash` = hash payload.
     */
    deviceSent({ destinationJid, message = {}, phash } = {}) {
        const o = { destinationJid, message }
        if (phash !== undefined) o.phash = phash
        return { deviceSentMessage: o }
    },

    /**
     * interactiveResponseMessage — balasan native flow (mis. user ngetuk tombol).
     * `nativeFlowResponseMessage` = { name, paramsJson, version }.
     */
    nativeFlowResponse({ name, paramsJson, version = 1, bodyText } = {}) {
        const body = bodyText != null ? { text: bodyText } : undefined
        const o = { nativeFlowResponseMessage: { name, paramsJson, version } }
        if (body) o.body = body
        return { interactiveResponseMessage: o }
    },

    /**
     * Tombol native flow ad-hoc. Nama tombol itu STRING CONVENTION — bukan enum
     * proto (NativeFlowButton cuma { name, buttonParamsJson }). Beberapa nama
     * yang kebaca di klien WA:
     *   quick_reply, cta_url, cta_copy, cta_call, cta_catalog, cta_reminder,
     *   cta_cancel_reminder, address_message, send_location, open_webview, mpm,
     *   galaxy_message, single_select, payment_info, review_and_pay,
     *   wa_payment_transaction_details, automated_greeting_message_view_catalog
     * `params` di-stringify otomatis.
     */
    nativeButton({ name, params = {}, displayText, url } = {}) {
        const payload = { ...params }
        if (displayText !== undefined) payload.display_text = displayText
        if (url !== undefined) payload.url = url
        return { name, buttonParamsJson: JSON.stringify(payload) }
    },

    /**
     * carouselMessage — kartu geser. Tiap kartu = InteractiveMessage penuh
     * (header/body/footer/nativeFlowMessage). `cards` array InteractiveMessage.
     */
    carousel({ cards = [], messageVersion = 1, carouselCardType = CAROUSEL_CARD.HSCROLL_CARDS } = {}) {
        return {
            interactiveMessage: {
                carouselMessage: { cards, messageVersion, carouselCardType },
            },
        }
    },

    /**
     * albumMessage — grup media jadi 1 album. `expectedImageCount` /
     * `expectedVideoCount` = berapa yang dikirim.
     */
    album({ expectedImageCount = 0, expectedVideoCount = 0 } = {}) {
        return { albumMessage: { expectedImageCount, expectedVideoCount } }
    },

    /** placeholderMessage — pesan cadangan (mis. media gagal render). */
    placeholder({ type = 0 } = {}) {
        return { placeholderMessage: { type } }
    },

    /** statusMentionMessage — mention status. Isi: quotedStatus. */
    statusMention({ message = {}, quotedStatus } = {}) {
        // statusMentionMessage di zapo = FutureProofMessage → field asli CUMA .message.
        // quotedStatus ada di class StatusMentionMessage TERPISAH yang gak nyambung
        // ke field top-level ini, jadi jangan diisi di sini (bakal dibuang diam2).
        // Pakai: Proto.statusMention({ message: { conversation: '...' } })
        void quotedStatus // dipertahankan buat API lama; gak ngarang wire
        return { statusMentionMessage: { message } }
    },

    /** questionResponseMessage — jawaban kuis. Isi: { key, text }. */
    questionResponse({ key, text } = {}) {
        return { questionResponseMessage: { key, text } }
    },

    /** statusQuestionAnswerMessage — { key, text }. */
    statusQuestionAnswer({ key, text } = {}) {
        return { statusQuestionAnswerMessage: { key, text } }
    },

    /** statusQuotedMessage — kutip status. { originalStatusId, text, thumbnail, type }. */
    statusQuoted({ originalStatusId, text, thumbnail, type } = {}) {
        return { statusQuotedMessage: { originalStatusId, text, thumbnail, type } }
    },

    // ── keluarga AI rich response ───────────────────────────────────────────

    /**
     * richResponseMessage — kartu AI ala Meta AI. Berisi `submessages` (array
     * AIRichResponseSubMessage) dengan `messageType` AI_RICH.
     *
     * Tiap submessage bisa bawa satu metadata: codeMetadata / tableMetadata /
     * gridImageMetadata / imageMetadata / latexMetadata / mapMetadata /
     * dynamicMetadata / contentItemsMetadata / messageText.
     */
    aiRich({ submessages = [], unifiedResponse, contextInfo } = {}) {
        const o = { submessages }
        if (unifiedResponse !== undefined) o.unifiedResponse = unifiedResponse
        if (contextInfo !== undefined) o.contextInfo = contextInfo
        return { richResponseMessage: o }
    },

    /** Submessage teks biasa (AI_RICH_RESPONSE_TEXT). */
    aiRichText(text) {
        return { messageType: AI_RICH.TEXT, messageText: text }
    },

    /** Submessage tabel (AI_RICH_RESPONSE_TABLE). rows = [[cell,...],...] */
    aiRichTable(rows = [], title) {
        const tableRows = rows.map((cells, i) => ({
            items: cells,
            isHeading: i === 0,
        }))
        const tableMetadata = { rows: tableRows }
        if (title !== undefined) tableMetadata.title = title
        return { messageType: AI_RICH.TABLE, tableMetadata }
    },

    /** Submessage code block (AI_RICH_RESPONSE_CODE). blocks = [{codeContent,highlightType}] */
    aiRichCode(codeLanguage, codeBlocks = []) {
        return {
            messageType: AI_RICH.CODE,
            codeMetadata: { codeLanguage, codeBlocks },
        }
    },

    /**
     * Submessage CONTENT_ITEMS (AI_RICH_RESPONSE_CONTENT_ITEMS = 9).
     * contentType: AI_CONTENT_ITEM.DEFAULT | CAROUSEL.
     * `reelItem` = { profileIconUrl, thumbnailUrl, title, videoUrl }.
     */
    aiRichContentItems({ contentType = AI_CONTENT_ITEM.DEFAULT, reelItem } = {}) {
        const contentItemsMetadata = { contentType }
        if (reelItem !== undefined) contentItemsMetadata.reelItem = reelItem
        return { messageType: AI_RICH.CONTENT_ITEMS, contentItemsMetadata }
    },

    /** Reel item buat aiRichContentItems. */
    reel({ profileIconUrl, thumbnailUrl, title, videoUrl } = {}) {
        const o = {}
        if (profileIconUrl !== undefined) o.profileIconUrl = profileIconUrl
        if (thumbnailUrl !== undefined) o.thumbnailUrl = thumbnailUrl
        if (title !== undefined) o.title = title
        if (videoUrl !== undefined) o.videoUrl = videoUrl
        return o
    },

    /**
     * botForwardedMessage — bungkus pesan biar keliatan forward dari bot AI.
     * Isi asli di `.message`. `forwardedAiBotMessageInfo` = {botJid,botName,creatorName}.
     */
    botForward({ message = {}, botJid, botName, creatorName } = {}) {
        // botForwardedMessage = FutureProofMessage → field asli CUMA .message.
        // forwardedAiBotMessageInfo itu field ContextInfo, jadi disisipkan ke
        // contextInfo pesan DALAM (kalau ada info bot & pesan punya contextInfo).
        if ((botJid || botName || creatorName) && message && typeof message === 'object') {
            const key = Object.keys(message).find(k => k.endsWith('Message') || k === 'conversation')
            if (key && message[key] && typeof message[key] === 'object') {
                message[key] = {
                    ...message[key],
                    contextInfo: {
                        ...(message[key].contextInfo ?? {}),
                        forwardedAiBotMessageInfo: { botJid, botName, creatorName },
                    },
                }
            }
        }
        return { botForwardedMessage: { message } }
    },

    /**
     * AI label "dibuat AI" di status — StatusAttribution.
     * type = STATUS_ATTR.AI_CREATED (7); source di AiCreatedAttribution.
     */
    aiStatusAttribution({ source = 0 } = {}) {
        return {
            aiCreatedAttribution: { source },
            type: STATUS_ATTR.AI_CREATED,
        }
    },

    /**
     * AI label di gambar — set `imageSourceType` di ImageMessage.
     * (Field media lain: url/mediaKey/directPath dll wajib sudah terisi.)
     */
    aiImage(fields = {}, source = IMAGE_SOURCE.AI_GENERATED) {
        return { imageMessage: { ...fields, imageSourceType: source } }
    },

    /**
     * botMetadata buat ContextInfo — bawa `messageDisclaimerText` (label
     * "dibalas AI"), personaId, modelMetadata, botQuotaMetadata, dll.
     */
    botMeta({ messageDisclaimerText, personaId, modelMetadata, botQuotaMetadata, ...rest } = {}) {
        const botMetadata = {}
        if (messageDisclaimerText !== undefined) botMetadata.messageDisclaimerText = messageDisclaimerText
        if (personaId !== undefined) botMetadata.personaId = personaId
        if (modelMetadata !== undefined) botMetadata.modelMetadata = modelMetadata
        if (botQuotaMetadata !== undefined) botMetadata.botQuotaMetadata = botQuotaMetadata
        Object.assign(botMetadata, rest)
        return { messageContextInfo: { botMetadata } }
    },

    /** invite newsletter jadi co-admin. */
    newsletterInvite({ newsletterJid, newsletterName, caption, inviteExpiration } = {}) {
        return {
            newsletterAdminInviteMessage: { newsletterJid, newsletterName, caption, inviteExpiration },
        }
    },
})

export default Proto
