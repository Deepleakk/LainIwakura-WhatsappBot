/**
 * replytype.js — TIPE REPLY bot, SATU tempat (jangan bikin copy di plugin).
 *
 * Tipe aktif disimpan di config.json TOP-LEVEL `replyType` (string, sama
 * kayak `.setmenu` nyimpen `menuType`). Command: `.setreply 1..7`.
 *
 * 7 TIPE (spesifikasi owner, Log 560):
 *   1. Default
 *      "Default whatsapp quoted style"
 *      → quote asli WA (id & stanza asli), tanpa metadata/random id.
 *   2. Forwarded Many Times
 *      "forwarded many times quoted style"
 *      → quote + contextInfo isForwarded + forwardingScore 43 (tanpa newsletter).
 *   3. Newsletter Forward
 *      "Forwarded from newsletter quoted style"
 *      → konten tetap + metadata forwarded newsletter (score 1).
 *   4. Link Preview
 *      "Link preview quoted style"
 *      → konten teks + link preview BESAR (previewType 1, botLink, thumb
 *        landscape shuffle), TANPA metadata forwarded newsletter.
 *   5. Document
 *      "Fake document metadata and fake verified quoted style"
 *      → konten documentMessage palsu 1 TB + quote fake order bergambar
 *        (participant 0@s.whatsapp.net, orderMessage + thumbnail, itemCount
 *        total fitur, sellerJid nomor bot, mediaDomainInfo), TANPA metadata
 *        forwarded newsletter.
 *   6. Fake Reply Vcard + Forwarded From Newsletter
 *      "Fake reply user vcard and forwarding from newsletter quoted style"
 *      → konten teks tetap + quote vCard user (participant 0@s.whatsapp.net)
 *        + metadata forwarded newsletter.
 *   7. Fake Group Reply + Forwarded From Newsletter + Catalog Preview
 *      "Fake group reply forward from newsletter and catalog link preview"
 *      → konten teks + link preview katalog KECIL (previewType 0,
 *        https://wa.me/c/<PairingNumber>, title nama bot, description
 *        "Total <N> Commands", thumb shuffle 320x320) + quote fake grup
 *        (participant 0@s.whatsapp.net, orderMessage + thumbnail, remoteJid
 *        newsletter, forwardingScore 99) + forwarded newsletter.
 *
 * Pemakaian:
 *   • `msg.reply(text)`            → otomatis ngikut tipe aktif (plugin ga usah edit)
 *   • `...msg.opsiReply({ ... })`  → buat plugin yg kirim manual
 *   • AIRich (messagebuilder)      → forwardingScore ikut skorForwardAktif()
 */
import { randomBytes } from 'node:crypto'
import { getConfig, saveConfig } from './session-config.js'
import { logError } from "./log.js"
import { commands as daftarCommands } from './commandLoader.js'
import { pathAset, dirShuffle } from '../function/asset.js'

/** skor forward "diteruskan berkali-kali" (type 2) */
export const SKOR_FORWARD = 43
/** skor quote fake grup (type 7) */
export const SKOR_FORWARD_GRUP = 99

// ── metadata per type ──────────────────────────────────────────────────────
/** TYPE 1 — reply biasa/kosong: cuma quote asli, tanpa metadata tambahan */
export const defaultReply = {}

/** TYPE 2 — "diteruskan berkali-kali" (forwarded many times, score 43) */
export const forwardedManyTime = {
    isForwarded: true,
    forwardingScore: SKOR_FORWARD
}

/** nama bot dari config ConfigBot.Bot.Name (fallback 'Lain Iwakura') */
export function namaBot() {
    let cfg = {}
    try {
        cfg = getConfig() ?? {}
    } catch {
        cfg = {}
    }
    const n = cfg?.ConfigBot?.Bot?.Name
    return String(n && n.trim() ? n.trim() : 'Lain Iwakura')
}

/** slug aman buat nama file dari nama bot */
function slugNama(nama) {
    return String(nama || 'bot')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'bot'
}

/** TOTAL FITUR = jumlah command unik (tanpa alias) di registry plugin */
export function totalFiturSync() {
    try {
        const sudah = new Set()
        let n = 0
        for (const [, c] of daftarCommands) {
            const m = c?.meta
            if (!m || sudah.has(m) || m.Active === false) continue
            sudah.add(m)
            n += [...new Set(m.Name ?? [])].filter(Boolean).length
        }
        return n
    } catch {
        return 0
    }
}

export async function totalFitur() {
    return totalFiturSync()
}

export function communityInfo() {
    let cfg = {}
    try {
        cfg = getConfig() ?? {}
    } catch {
        cfg = {}
    }
    const c = cfg?.ConfigBot?.community ?? cfg?.community ?? {}
    return {
        botLink: String(c.botLink ?? ''),
        linkName: String(c.linkName ?? ''),
        newsletterId: String(c.newsletterId ?? ''),
        newsletterName: String(c.newsletterName ?? ''),
        linkch: String(c.linkch ?? '')
    }
}

const THUMB_LINK = () => ['landscape1', 'landscape2', 'landscape3'].map(pathAset)
const DIR_SHUFFLE = () => dirShuffle()

/** batas aman ukuran thumbnail inline (WA sering ga render kalau kegedean) */
export const BATAS_THUMBNAIL = 16 * 1024

/**
 * Thumbnail JPEG hasil SHUFFLE acak dari `assets/image/Shuffle` tiap kirim.
 * Ukurannya dipaksa KECIL (<= 16 KB) supaya WA mau merender gambarnya.
 */
export async function thumbShuffle(width = 320, height = 320) {
    try {
        const { existsSync, readdirSync, readFileSync } = await import('node:fs')
        const { join } = await import('node:path')
        const dir = DIR_SHUFFLE()
        let kandidat = []
        if (existsSync(dir)) {
            kandidat = readdirSync(dir)
                .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
                .map((f) => join(dir, f))
        }
        if (!kandidat.length) kandidat = THUMB_LINK().filter((p) => existsSync(p))
        if (!kandidat.length) return null
        const sharp = await (await import('../function/sharp-limit.js')).sharpTerbatas()
        const mentah = readFileSync(kandidat[Math.floor(Math.random() * kandidat.length)])
        let w = width
        let h = height
        for (let i = 0; i < 6; i++) {
            for (const q of [80, 70, 60, 50, 40]) {
                const buf = await sharp(mentah).resize(w, h, { fit: 'cover' }).jpeg({ quality: q }).toBuffer()
                if (buf.length <= BATAS_THUMBNAIL) return buf
            }
            w = Math.max(120, Math.round(w * 0.8))
            h = Math.max(120, Math.round(h * 0.8))
        }
        return await sharp(mentah).resize(200, 200, { fit: 'cover' }).jpeg({ quality: 40 }).toBuffer()
    } catch {
        return null
    }
}

/**
 * Thumbnail LANDSCAPE acak dari folder Shuffle buat linkPreview besar (tipe 4).
 * Balikin `{ bytes, width, height }` atau null kalau sharp/aset tidak tersedia.
 */
export async function thumbShuffleLandscape(width = 640, height = 360, batasByte = 100 * 1024) {
    try {
        const { existsSync, readdirSync, readFileSync } = await import('node:fs')
        const { join } = await import('node:path')
        const dir = DIR_SHUFFLE()
        let kandidat = []
        if (existsSync(dir)) {
            kandidat = readdirSync(dir)
                .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
                .map((f) => join(dir, f))
        }
        if (!kandidat.length) kandidat = THUMB_LINK().filter((p) => existsSync(p))
        if (!kandidat.length) return null
        const sharp = await (await import('../function/sharp-limit.js')).sharpTerbatas()
        const mentah = readFileSync(kandidat[Math.floor(Math.random() * kandidat.length)])
        let w = width
        let h = height
        for (let i = 0; i < 6; i++) {
            for (const q of [80, 70, 60, 50, 40]) {
                const buf = await sharp(mentah).resize(w, h, { fit: 'cover' }).jpeg({ quality: q }).toBuffer()
                if (buf.length <= batasByte) return { bytes: buf, width: w, height: h }
            }
            w = Math.max(160, Math.round(w * 0.8))
            h = Math.max(90, Math.round(h * 0.8))
        }
        const buf = await sharp(mentah).resize(w, h, { fit: 'cover' }).jpeg({ quality: 40 }).toBuffer()
        return { bytes: buf, width: w, height: h }
    } catch {
        return null
    }
}

// cache thumbnail quote fake order (tipe 5 & 7) — opsiReply sinkron, commandReplyType async
let cacheThumbOrder = null
let cacheThumbCatalog = null

/**
 * Siapkan cache thumbnail quote fake order biar `opsiReply()` (sinkron) tetap
 * bisa bikin quote bergambar. Dipanggil socket saat startBot().
 */
export async function prewarmReplyType() {
    const [a, b] = await Promise.all([
        thumbShuffle(300, 300).catch(() => null),
        thumbShuffle(320, 320).catch(() => null)
    ])
    if (a) cacheThumbOrder = a
    if (b) cacheThumbCatalog = b
    return { order: !!cacheThumbOrder, catalog: !!cacheThumbCatalog }
}

/** nomor bot (PairingNumber) tanpa simbol, buat URL catalog */
export function nomorBot() {
    let cfg = {}
    try {
        cfg = getConfig() ?? {}
    } catch {
        cfg = {}
    }
    return String(cfg?.ConfigBot?.Bot?.PairingNumber ?? '').replace(/\D/g, '')
}

/** nomor cadangan kalau PairingNumber kosong — catalog tetap pakai nomor bot */
export const NOMOR_CATALOG_DUMMY = '6281234567890'

/** kode invite palsu: kartu tampil, tapi bukan link grup asli */
export const LINK_INVITE_DUMMY = '00000000000000000000'

/** batas ukuran file palsu buat tipe 5 (document) = 1 TB */
export const UKURAN_FILE_1TB = 1024 ** 4

/** masa berlaku invite admin newsletter (7 hari, dalam DETIK) */
export const MASA_INVITE_DETIK = 7 * 24 * 60 * 60

/** ORDER message palsu buat quote fake (tipe 5 & 7). */
function buatOrderMessage(teks, thumb) {
    const bot = namaBot()
    const pn = nomorBot() || NOMOR_CATALOG_DUMMY
    return {
        orderId: String(Math.floor(Math.random() * 1e16)).padStart(16, '0'),
        ...(thumb ? { thumbnail: thumb } : {}),
        itemCount: totalFiturSync(),
        status: 1,
        surface: 1,
        message: String(teks ?? '').trim() || namaBot(),
        orderTitle: bot,
        sellerJid: `${pn}@s.whatsapp.net`,
        token: randomBytes(32).toString('base64'),
        totalAmount1000: 0,
        totalCurrencyCode: 'USD',
        messageVersion: 2,
        contextInfo: {
            mentionedJid: [],
            groupMentions: [],
            statusAttributions: [],
            mediaDomainInfo: { mediaKeyDomain: 2 }
        }
    }
}

/** Quote design fake order — participant 0@s.whatsapp.net (header "WhatsApp"). */
function quoteOrderSync(teks, thumb) {
    return { orderMessage: buatOrderMessage(teks, thumb) }
}

/** Quote design fake vCard user — contactMessage (header "WhatsApp"). */
function quoteVcardSync(vc = {}) {
    const nama = String(vc?.nama || '').trim() || 'User'
    const waid = String(vc?.waid || '').replace(/\D/g, '')
    const vcard = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `N:;${nama};;;`,
        `FN:${nama}`,
        `TEL;type=Mobile;waid=${waid}:+${waid}`,
        'END:VCARD'
    ].join('\n')
    return { contactMessage: { displayName: nama, vcard } }
}

/** metadata forwarded newsletter (level contextInfo proto) */
function metadataForwardNewsletter(community = communityInfo(), skor = 1) {
    return {
        isForwarded: true,
        forwardingScore: skor,
        forwardedNewsletterMessageInfo: {
            newsletterJid: community.newsletterId,
            serverMessageId: Math.floor(Math.random() * 90000) + 1000,
            newsletterName: community.newsletterName
        },
        forwardOrigin: 0
    }
}

/**
 * TYPE 3 — "diteruskan dari newsletter/saluran".
 * Konten tetap (teks) + metadata forwarded newsletter di contextInfo.
 */
export function kontenNewsletterForward(teks, community = communityInfo()) {
    return {
        extendedTextMessage: {
            text: String(teks ?? ''),
            previewType: 0,
            contextInfo: {
                mentionedJid: [],
                groupMentions: [],
                statusAttributions: [],
                ...metadataForwardNewsletter(community, 1)
            }
        },
        messageContextInfo: {
            threadId: [],
            messageSecret: randomBytes(32)
        }
    }
}

/**
 * TYPE 4 — konten teks + LINK PREVIEW BESAR (previewType 1).
 * URL = community.botLink, judul = linkName, deskripsi = newsletterName,
 * thumbnail LANDSCAPE shuffle.
 */
export async function kontenLinkPreview(teks, community = communityInfo(), urlPaksa = '') {
    const url = String(urlPaksa || community.botLink || 'https://whatsapp.com').trim()
    const thumb = await thumbShuffleLandscape(640, 360)
    const isi = String(teks ?? '').trim()
    const text = isi.includes(url) ? isi : (isi ? `${url}\n${isi}` : url)
    return {
        extendedTextMessage: {
            text,
            matchedText: url,
            canonicalUrl: url,
            title: community.linkName || namaBot(),
            description: String(community.newsletterName || '').slice(0, 300),
            previewType: 1,
            ...(thumb ? {
                jpegThumbnail: thumb.bytes,
                thumbnailWidth: thumb.width,
                thumbnailHeight: thumb.height
            } : {})
        }
    }
}

/**
 * TYPE 5 — DOCUMENT MESSAGE palsu: mimetype `image/jpeg`, thumbnail foto
 * SHUFFLE, ukuran file `fileLength` = 1 TB. Caption = teks reply.
 */
export async function kontenDocument(teks, community = communityInfo()) {
    const thumb = await thumbShuffle(240, 240)
    const sha = () => randomBytes(32)
    const bot = namaBot()
    return {
        documentMessage: {
            mimetype: 'image/jpeg',
            fileName: String(bot ?? '').replace(/[^\p{L}\p{N}\s]/gu, '').trim() || bot,
            title: bot,
            fileLength: UKURAN_FILE_1TB,
            pageCount: 1,
            url: `https://mmg.whatsapp.net/v/t62.7119-24/${slugNama(bot)}-${Date.now()}.enc`,
            directPath: `/v/t62.7119-24/${slugNama(bot)}-${Date.now()}.enc`,
            mediaKey: sha(),
            mediaKeyTimestamp: Math.floor(Date.now() / 1000),
            fileSha256: sha(),
            fileEncSha256: sha(),
            ...(thumb ? { jpegThumbnail: thumb } : {}),
            caption: String(teks ?? '')
        }
    }
}

/** ORDER message sebagai KONTEN (kompatibilitas / tidak dipakai tipe baru). */
export async function kontenOrder(teks, community = communityInfo(), jid = '') {
    const thumb = await thumbShuffle(300, 300)
    const bot = namaBot()
    const pn = nomorBot()
    return {
        orderMessage: {
            ...buatOrderMessage(teks, thumb),
            sellerJid: jid || (pn ? `${pn}@s.whatsapp.net` : community.newsletterId || '')
        }
    }
}

/**
 * TYPE 7 — CATALOG: linkpreview kartu katalog WhatsApp KECIL (previewType 0).
 * URL = https://wa.me/c/<PairingNumber>, title = nama bot,
 * description = "Total <N> Commands", thumbnail shuffle 320x320.
 */
export async function kontenCatalog(teks, info = {}) {
    const nomor = nomorBot() || NOMOR_CATALOG_DUMMY
    const url = `https://wa.me/c/${nomor}`
    const thumb = await thumbShuffle(320, 320)
    const isi = String(teks ?? '').trim()
    const text = isi.includes(url) ? isi : (isi ? `${url}\n${isi}` : url)
    return {
        extendedTextMessage: {
            text,
            matchedText: url,
            canonicalUrl: url,
            title: namaBot(),
            description: `Total ${totalFiturSync()} Commands`.slice(0, 300),
            previewType: 0,
            ...(thumb ? { jpegThumbnail: thumb, thumbnailWidth: 320, thumbnailHeight: 320 } : {})
        }
    }
}

/** Kompatibilitas: quote vCard user (dulu konten tipe 8). */
export function kontenVcard(info = {}, community = communityInfo()) {
    const nama = String(info.pushName || '').trim() || 'User'
    const angka = String(info.senderNumber || info.senderBare || '').replace(/\D/g, '')
    const waid = angka || String(info.senderBare || '').replace(/\D/g, '')
    return {
        extendedTextMessage: {
            text: String(info.teks ?? ''),
            contextInfo: {
                stanzaId: randomBytes(5).toString('hex'),
                participant: '0@s.whatsapp.net',
                quotedMessage: quoteVcardSync({ nama, waid }),
                quotedType: 0,
                ...metadataForwardNewsletter(community, 1)
            }
        }
    }
}

/** ukuran preview event invite — WAJIB 16:9 (temuan penemu: selain ini ga kelihatan) */
export const UKURAN_EVENT_PREVIEW = { w: 1086, h: 611 }

/**
 * UNDANGAN EVENT (`eventInviteMessage`) — dipakai `.cate` type 2 & `.totalfitur`.
 * Foto preview HARUS 1086x611 (16:9), butuh stanza `<meta context_source="event_invitation">`.
 */
export async function kontenEventInvite(teks, info = {}) {
    const thumb = info.thumbnail ?? await thumbShuffle(UKURAN_EVENT_PREVIEW.w, UKURAN_EVENT_PREVIEW.h)
    const nama = namaBot()
    const judul = String(info.judul ?? '').trim() || nama
    const sekarang = Math.floor(Date.now() / 1000)
    const expired = info.expired === true
    const mulai = Number(info.startTime ?? (expired ? sekarang - 24 * 60 * 60 : sekarang))
    const selesai = info.endTime != null
        ? Number(info.endTime)
        : (expired ? Math.min(sekarang - 60 * 60, mulai + 60 * 60) : null)
    const deskripsi = info.deskripsi ?? teks
    return {
        eventInviteMessage: {
            eventId: String(info.eventId ?? `evt-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`),
            eventTitle: judul.slice(0, 100),
            caption: String(deskripsi ?? ''),
            startTime: String(mulai),
            ...(selesai != null ? { endTime: String(selesai) } : {}),
            ...(thumb ? { jpegThumbnail: thumb } : {})
        }
    }
}

/** customNodes buat event invite: `<meta context_source="event_invitation">` wajib. */
export function nodeEventInvite() {
    return [
        { tag: 'meta', attrs: { context_source: 'event_invitation' } },
        {
            tag: 'biz',
            attrs: {},
            content: [{
                tag: 'quality_control',
                attrs: { decision_id: randomBytes(20).toString('hex') },
                content: [{ tag: 'decision_source', attrs: { value: 'df' } }]
            }]
        }
    ]
}

export const REPLY_TYPES = {
    1: {
        id: 1,
        nama: 'Default',
        singkat: 'Default whatsapp quoted style',
        deskripsi: 'Default whatsapp quoted style',
        contextInfo: () => defaultReply
    },
    2: {
        id: 2,
        nama: 'Forwarded Many Times',
        singkat: 'forwarded many times quoted style',
        deskripsi: 'forwarded many times quoted style',
        contextInfo: () => forwardedManyTime
    },
    3: {
        id: 3,
        nama: 'Newsletter Forward',
        singkat: 'Forwarded from newsletter quoted style',
        deskripsi: 'Forwarded from newsletter quoted style',
        contextInfo: () => ({})
    },
    4: {
        id: 4,
        nama: 'Link Preview',
        singkat: 'Link preview quoted style',
        deskripsi: 'Link preview quoted style',
        contextInfo: () => ({})
    },
    5: {
        id: 5,
        nama: 'Document',
        singkat: 'Fake document metadata and fake verified quoted style',
        deskripsi: 'Fake document metadata and fake verified quoted style',
        contextInfo: () => ({})
    },
    6: {
        id: 6,
        nama: 'Fake Reply Vcard + Forwarded From Newsletter',
        singkat: 'Fake reply user vcard and forwarding from newsletter quoted style',
        deskripsi: 'Fake reply user vcard and forwarding from newsletter quoted style',
        contextInfo: () => ({})
    },
    7: {
        id: 7,
        nama: 'Fake Group Reply + Forwarded From Newsletter + Catalog Preview',
        singkat: 'Fake group reply forward from newsletter and catalog link preview',
        deskripsi: 'Fake group reply forward from newsletter and catalog link preview',
        contextInfo: () => ({})
    }
}

export const DAFTAR_TYPE = [1, 2, 3, 4, 5, 6, 7]

/** terima angka/string apa aja → 1..7 (invalid → 1) */
export function normalisasiReplyType(v) {
    const n = Number(v)
    return REPLY_TYPES[n] ? n : 1
}

/** tipe yang lagi aktif (config.json top-level `replyType`) */
export function replyTypeAktif() {
    try {
        const cfg = getConfig() ?? {}
        const raw = cfg.replyType
            ?? cfg.ConfigBot?.replyType
            ?? cfg.ConfigBot?.Settings?.SetReply
            ?? cfg.ConfigBot?.Settings?.ReplyType
        return normalisasiReplyType(raw)
    } catch {
        return 1
    }
}

/** simpan tipe aktif ke config.json (`replyType`) — persist antar restart */
export function simpanReplyType(tipe) {
    const t = normalisasiReplyType(tipe)
    try {
        const cfg = getConfig()
        if (cfg) {
            cfg.replyType = String(t)
            saveConfig(cfg)
        }
    } catch (err) {
        logError('[replytype] gagal simpan config:', err.message)
    }
    return t
}

/** Metadata contextInfo dasar per tipe (level opsi). */
export function contextInfoReply(type = replyTypeAktif()) {
    switch (normalisasiReplyType(type)) {
        case 2:
            return forwardedManyTime
        case 1:
        default:
            return defaultReply
    }
}

/**
 * Skor forward yg dipakai pesan keluar (dipakai juga sama AIRich/messagebuilder):
 * tipe 2 → 43, tipe 7 → 99, sisanya 1.
 */
export function skorForwardAktif() {
    const t = replyTypeAktif()
    if (t === 2) return SKOR_FORWARD
    if (t === 7) return SKOR_FORWARD_GRUP
    return 1
}

function idQuotePalsu() {
    return randomBytes(5).toString('hex')
}

/** Ambil teks dari konten command kalau kontennya bertipe teks. */
export function teksKontenReply(konten) {
    if (typeof konten === 'string') return konten
    if (!konten || typeof konten !== 'object') return null
    if (typeof konten.text === 'string' && (konten.type === 'text' || konten.type === undefined)) return konten.text
    if (typeof konten.conversation === 'string') return konten.conversation
    if (typeof konten.extendedTextMessage?.text === 'string') return konten.extendedTextMessage.text
    return null
}

/**
 * contextInfo lengkap level KONTEN: quote + metadata forwarded newsletter.
 * Ditempel LANGSUNG di proto konten (bukan cuma opsi) supaya header
 * "Forwarded / nama saluran / View channel" tampil di semua versi zapo.
 */
export function contextInfoKonten(opsi, tipe, community = communityInfo()) {
    const t = normalisasiReplyType(tipe)
    const q = opsi?.quote
    const pakaiNewsletter = t === 3 || t === 6 || t === 7
    const skor = t === 7 ? SKOR_FORWARD_GRUP : 1
    return {
        mentionedJid: [],
        groupMentions: [],
        statusAttributions: [],
        ...(q?.id ? { stanzaId: q.id } : {}),
        ...(q?.participant ? { participant: q.participant } : {}),
        ...(q?.message ? { quotedMessage: q.message } : {}),
        ...(t === 7 && community.newsletterId ? { remoteJid: community.newsletterId } : {}),
        quotedType: 0,
        ...(pakaiNewsletter ? metadataForwardNewsletter(community, skor) : {})
    }
}

/** contextInfo proto → format INPUT zapo (buat konten typed: media/teks). */
function contextInfoKeInput(ctx) {
    return {
        ...(ctx?.stanzaId ? { quotedMessageId: ctx.stanzaId } : {}),
        ...(ctx?.participant ? { quotedParticipant: ctx.participant } : {}),
        ...(ctx?.quotedMessage ? { quotedMessage: ctx.quotedMessage } : {}),
        ...(ctx?.isForwarded !== undefined ? { isForwarded: ctx.isForwarded } : {}),
        ...(ctx?.forwardingScore !== undefined ? { forwardingScore: ctx.forwardingScore } : {}),
        raw: {
            ...(ctx?.forwardedNewsletterMessageInfo
                ? { forwardedNewsletterMessageInfo: ctx.forwardedNewsletterMessageInfo }
                : {}),
            ...(ctx?.remoteJid ? { remoteJid: ctx.remoteJid } : {}),
            forwardOrigin: ctx?.forwardOrigin ?? 0,
            quotedType: ctx?.quotedType ?? 0
        }
    }
}

const KUNCI_PROTO_BUKAN_KONTEN = new Set([
    'messageContextInfo', 'senderKeyDistributionMessage',
    'fastRatchetKeySenderKeyDistributionMessage'
])

/** Tempel contextInfo level KONTEN ke konten NON-TEKS tanpa merusak payload. */
export function tempelContextInfoKonten(konten, ctx) {
    if (!ctx) return konten
    if (typeof konten === 'string') {
        return { extendedTextMessage: { text: konten, contextInfo: { ...ctx } } }
    }
    if (!konten || typeof konten !== 'object' || Array.isArray(konten) || Buffer.isBuffer(konten)) return konten
    if (typeof konten.type === 'string') {
        if (TIPE_KIRIM_TANPA_QUOTE.has(konten.type)) return konten
        return {
            ...konten,
            contextInfo: { ...(konten.contextInfo ?? {}), ...contextInfoKeInput(ctx) }
        }
    }
    if (!kontenBisaQuote(konten)) return konten
    const key = Object.keys(konten).find((k) => !KUNCI_PROTO_BUKAN_KONTEN.has(k))
    if (!key || KUNCI_PROTO_TANPA_QUOTE.has(key)) return konten
    const isi = konten[key]
    if (!isi || typeof isi !== 'object' || Array.isArray(isi) || ArrayBuffer.isView(isi)) return konten
    return {
        ...konten,
        [key]: {
            ...isi,
            contextInfo: { ...(isi.contextInfo ?? {}), ...ctx }
        }
    }
}

/** linkPreview typed `{ matchedText, previewType, title, description, thumbnail }` → field extendedTextMessage proto. */
function previewKeExtended(text, lp = {}) {
    const thumb = lp?.thumbnail?.bytes
    const w = Number(lp?.thumbnail?.width ?? lp?.thumbnail?.w ?? 0)
    const h = Number(lp?.thumbnail?.height ?? lp?.thumbnail?.h ?? 0)
    return {
        text: String(text ?? ''),
        ...(lp?.matchedText ? { matchedText: String(lp.matchedText) } : {}),
        ...(lp?.canonicalUrl || lp?.matchedText
            ? { canonicalUrl: String(lp.canonicalUrl ?? lp.matchedText) }
            : {}),
        ...(lp?.title ? { title: String(lp.title) } : {}),
        ...(lp?.description ? { description: String(lp.description).slice(0, 300) } : {}),
        previewType: lp?.previewType ?? 0,
        ...(thumb?.length ? {
            jpegThumbnail: thumb,
            ...(w > 0 ? { thumbnailWidth: w } : {}),
            ...(h > 0 ? { thumbnailHeight: h } : {})
        } : {})
    }
}

/** Konten teks (string/typed/raw/conversation) → raw extendedTextMessage + contextInfo level KONTEN. */
function teksMentahDenganContext(konten, teks, ctx, tambahan = {}) {
    if (konten && typeof konten === 'object' && konten.extendedTextMessage && typeof konten.extendedTextMessage === 'object') {
        const ext = konten.extendedTextMessage
        return {
            ...konten,
            extendedTextMessage: {
                ...ext,
                ...tambahan,
                contextInfo: { ...(ext.contextInfo ?? {}), ...ctx }
            }
        }
    }
    if (konten && typeof konten === 'object' && konten.type === 'text') {
        const isi = konten.linkPreview !== undefined
            ? previewKeExtended(konten.text ?? teks, konten.linkPreview)
            : { text: String(konten.text ?? teks) }
        return {
            extendedTextMessage: {
                ...tambahan,
                ...isi,
                contextInfo: { ...ctx }
            },
            ...(konten.messageContextInfo ? { messageContextInfo: konten.messageContextInfo } : {})
        }
    }
    return {
        extendedTextMessage: {
            ...tambahan,
            text: String(teks ?? ''),
            contextInfo: { ...ctx }
        },
        ...(konten?.messageContextInfo ? { messageContextInfo: konten.messageContextInfo } : {})
    }
}

/**
 * Opsi kirim (buat client.message.send) yg udah bawa quote + metadata tipe.
 * @param {object|null|undefined} quote  key pesan yg di-reply
 * @param {object} [opts]                opsi tambahan (mentions, replyType override, …)
 */
export function opsiReply(quote, opts = {}) {
    const { replyType, quote: quoteDariOpts, ...rest } = opts ?? {}
    const tipe = normalisasiReplyType(replyType ?? replyTypeAktif())
    const ctx = contextInfoReply(tipe)
    // QUOTE ARGUMEN MENANG: `rest.quote` tidak menimpa quote pesan yang di-reply.
    const q = quote ?? quoteDariOpts
    const hasil = q ? { ...rest, quote: q } : { ...rest }

    if (q && typeof q === 'object') {
        const { _vc, _cmd, ...sisa } = q
        if (tipe === 1) {
            // Default WA: id & stanza ASLI, tanpa random id/metadata.
            hasil.quote = { ...sisa }
        } else if (tipe === 2) {
            hasil.quote = { ...sisa, id: idQuotePalsu() }
        } else if (tipe === 5 || tipe === 7) {
            // Fake order bergambar (participant 0@s.whatsapp.net).
            // Teks item = command yang sedang dieksekusi (`_cmd` dari message.js),
            // fallback teks pesan yang di-quote, lalu nama bot.
            const teksQuote = String(_cmd ?? '').trim()
                || teksKontenReply(sisa.message)
                || namaBot()
            const thumb = tipe === 7 ? cacheThumbCatalog : cacheThumbOrder
            hasil.quote = {
                id: idQuotePalsu(),
                participant: '0@s.whatsapp.net',
                message: quoteOrderSync(teksQuote, thumb)
            }
        } else if (tipe === 6) {
            // Fake vCard user (participant 0@s.whatsapp.net).
            hasil.quote = {
                id: idQuotePalsu(),
                participant: '0@s.whatsapp.net',
                message: quoteVcardSync(_vc)
            }
        } else {
            hasil.quote = { ...sisa, id: idQuotePalsu() }
        }
    }

    let gabung = { ...(rest.contextInfo ?? {}), ...ctx }
    if (tipe === 2) {
        // Forwarded many times score 43 — TANPA metadata newsletter.
        gabung = {
            ...gabung,
            isForwarded: true,
            forwardingScore: gabung.forwardingScore ?? SKOR_FORWARD
        }
    } else if (tipe >= 3 && tipe !== 4 && tipe !== 5) {
        const kom = communityInfo()
        const skor = tipe === 7 ? SKOR_FORWARD_GRUP : 1
        gabung = {
            ...gabung,
            isForwarded: gabung.isForwarded ?? true,
            forwardingScore: gabung.forwardingScore ?? skor,
            raw: {
                ...(gabung.raw ?? {}),
                forwardedNewsletterMessageInfo: {
                    newsletterJid: kom.newsletterId,
                    serverMessageId: Math.floor(Math.random() * 90000) + 1000,
                    newsletterName: kom.newsletterName
                },
                forwardOrigin: 0,
                quotedType: 0,
                ...(tipe === 7 && kom.newsletterId ? { remoteJid: kom.newsletterId } : {})
            }
        }
    }
    if (Object.keys(gabung).length) hasil.contextInfo = gabung

    return hasil
}

/** true kalau command sudah bawa linkPreview/matchedText sendiri. */
function jenisPreviewSendiri(konten) {
    if (!konten || typeof konten !== 'object') return null
    if (konten.type === 'text' && konten.linkPreview !== undefined) return 'typed'
    if (typeof konten.extendedTextMessage?.text === 'string'
        && konten.extendedTextMessage.matchedText !== undefined) return 'ext'
    return null
}

/** Refresh thumbnail quote fake order (tipe 5/7) secara async sebelum kirim. */
async function segarkanThumbQuote(opsi, tipe) {
    if (!opsi?.quote?.message?.orderMessage) return
    const ukuran = tipe === 7 ? 320 : 300
    const thumb = await thumbShuffle(ukuran, ukuran).catch(() => null)
    if (!thumb) return
    if (tipe === 7) cacheThumbCatalog = thumb
    else cacheThumbOrder = thumb
    opsi.quote = {
        ...opsi.quote,
        message: {
            orderMessage: {
                ...opsi.quote.message.orderMessage,
                thumbnail: thumb
            }
        }
    }
}

/**
 * commandReplyType — dekorasi reply tiap tipe (Log 560, 7 tipe).
 *
 *  • Tipe 1: konten & quote apa adanya (Default WA, id asli).
 *  • Tipe 2: konten tetap; quote id random + forwarded score 43 tanpa newsletter.
 *  • Tipe 3: konten tetap + quote + metadata forwarded newsletter (score 1).
 *  • Tipe 4: konten teks + link preview BESAR previewType 1 (botLink, thumb
 *    landscape shuffle) + quote, TANPA metadata forwarded newsletter.
 *  • Tipe 5: konten documentMessage palsu 1 TB + quote fake order bergambar
 *    (participant 0@), TANPA metadata forwarded newsletter.
 *  • Tipe 6: konten teks tetap + quote fake vCard user (participant 0@) +
 *    metadata forwarded newsletter.
 *  • Tipe 7: konten teks + link preview katalog KECIL previewType 0
 *    (wa.me/c/<PairingNumber>, title nama bot, Total N Commands, thumb shuffle
 *    320x320) + quote fake grup (participant 0@, orderMessage + thumbnail,
 *    remoteJid newsletter, forwardingScore 99) + metadata forwarded newsletter.
 *
 * @param {string|object} konten  konten command (string teks / proto / typed content)
 * @param {object|null} quote     key pesan yang di-reply (quoteKey)
 * @param {object} [opts]         opsi kirim tambahan (mentions, contextInfo, replyType, jid, …)
 * @returns {Promise<{konten: string|object, opsi: object}>}
 */
export async function commandReplyType(konten, quote, opts = {}) {
    const { replyType, jid, ...rest } = opts ?? {}
    const tipe = normalisasiReplyType(replyType ?? replyTypeAktif())
    const opsi = opsiReply(quote, { ...rest, replyType: tipe })

    // Tipe 1 & 2: tidak ada design konten.
    if (tipe === 1 || tipe === 2) return { konten, opsi }

    // Tipe 5/7: quote fake order butuh thumbnail — refresh async biar selalu bergambar.
    if (tipe === 5 || tipe === 7) await segarkanThumbQuote(opsi, tipe)

    const kom = communityInfo()
    const ctxKonten = contextInfoKonten(opsi, tipe, kom)
    const teks = teksKontenReply(konten)

    // ── tipe 3 & 6: konten teks tetap + quote + metadata forwarded newsletter ─
    if (tipe === 3 || tipe === 6) {
        if (teks === null) return { konten: tempelContextInfoKonten(konten, ctxKonten), opsi }
        return { konten: teksMentahDenganContext(konten, teks, ctxKonten), opsi }
    }

    // ── tipe 5: konten document palsu 1 TB + quote fake order ────────────────
    if (tipe === 5) {
        if (teks === null) return { konten: tempelContextInfoKonten(konten, ctxKonten), opsi }
        const doc = await kontenDocument(teks, kom)
        return {
            konten: {
                ...doc,
                documentMessage: {
                    ...doc.documentMessage,
                    contextInfo: { ...(doc.documentMessage.contextInfo ?? {}), ...ctxKonten }
                }
            },
            opsi
        }
    }

    // ── tipe 4 & 7: link preview (besar / katalog kecil) ─────────────────────
    if (teks === null) return { konten: tempelContextInfoKonten(konten, ctxKonten), opsi }

    const jenisPreview = jenisPreviewSendiri(konten)
    if (jenisPreview === 'typed') {
        const ext = previewKeExtended(konten.text ?? teks, konten.linkPreview)
        return {
            konten: {
                extendedTextMessage: { ...ext, contextInfo: { ...ctxKonten } },
                ...(konten.messageContextInfo ? { messageContextInfo: konten.messageContextInfo } : {})
            },
            opsi
        }
    }
    if (jenisPreview === 'ext') {
        return {
            konten: {
                ...konten,
                extendedTextMessage: {
                    ...konten.extendedTextMessage,
                    contextInfo: { ...(konten.extendedTextMessage.contextInfo ?? {}), ...ctxKonten }
                }
            },
            opsi
        }
    }

    let url, title, description, previewType, thumb
    if (tipe === 4) {
        url = String(kom.botLink || 'https://whatsapp.com').trim()
        title = kom.linkName || namaBot()
        description = String(kom.newsletterName || '')
        previewType = 1
        thumb = await thumbShuffleLandscape(640, 360)
    } else {
        const nomor = nomorBot() || NOMOR_CATALOG_DUMMY
        url = `https://wa.me/c/${nomor}`
        title = namaBot()
        description = `Total ${totalFiturSync()} Commands`
        previewType = 0
        const tb = await thumbShuffle(320, 320).catch(() => null)
        thumb = tb ? { bytes: tb, width: 320, height: 320 } : null
    }
    description = description.slice(0, 300)

    const isi = String(teks ?? '')
    const text = isi.includes(url) ? isi : (isi.trim() ? `${url}\n${isi}` : url)
    const extLama = konten && typeof konten === 'object' && konten.extendedTextMessage
        ? konten.extendedTextMessage
        : null
    const ext = {
        ...(extLama ?? {}),
        text,
        matchedText: url,
        canonicalUrl: url,
        title,
        description,
        previewType,
        ...(thumb ? {
            jpegThumbnail: thumb.bytes,
            thumbnailWidth: thumb.width,
            thumbnailHeight: thumb.height
        } : {}),
        contextInfo: { ...(extLama?.contextInfo ?? {}), ...ctxKonten }
    }
    return {
        konten: {
            extendedTextMessage: ext,
            ...(konten?.messageContextInfo ? { messageContextInfo: konten.messageContextInfo } : {})
        },
        opsi
    }
}

/** Kompatibilitas pemanggil lama: konten per tipe (null = kirim teks biasa). */
export function kontenReply(teks, tipe = replyTypeAktif(), jid = '', info = {}) {
    switch (normalisasiReplyType(tipe)) {
        case 4:
            return kontenLinkPreview(teks)
        case 5:
            return kontenDocument(teks)
        case 7:
            return kontenCatalog(teks, { ...info, jid })
        default:
            return null
    }
}

// ── AUTO-DETECT konten yang TIDAK bisa ditempeli quote/meta reply ──────────
const TIPE_KIRIM_TANPA_QUOTE = new Set([
    'reaction', 'revoke', 'pin', 'unpin', 'keep', 'unkeep',
    'unschedule', 'poll-vote', 'event-response', 'sticker-pack'
])
const KUNCI_PROTO_TANPA_QUOTE = new Set([
    'reactionMessage', 'protocolMessage', 'stickerPackMessage',
    'messageContextInfo', 'senderKeyDistributionMessage',
    'fastRatchetKeySenderKeyDistributionMessage',
    'pinInChatMessage', 'pollUpdateMessage', 'keepInChatMessage'
])

/** true = konten boleh/tahan ditempeli quote + metadata replytype lewat contextInfo. */
export function kontenBisaQuote(konten) {
    if (typeof konten === 'string') return true
    if (!konten || typeof konten !== 'object' || Array.isArray(konten) || Buffer.isBuffer(konten)) return true
    if (typeof konten.type === 'string') return !TIPE_KIRIM_TANPA_QUOTE.has(konten.type)
    for (const k of Object.keys(konten)) {
        if (KUNCI_PROTO_TANPA_QUOTE.has(k)) return false
    }
    return true
}

/** label buat help/menu */
export function labelReplyType(type = replyTypeAktif()) {
    const t = normalisasiReplyType(type)
    return `type ${t} — ${REPLY_TYPES[t].nama}: ${REPLY_TYPES[t].deskripsi}`
}
