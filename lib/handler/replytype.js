/**
 * replytype.js — TIPE REPLY bot, SATU tempat (jangan bikin copy di plugin).
 *
 * Tipe aktif disimpan di config.json TOP-LEVEL `replyType` (string, sama
 * kayak `.setmenu` nyimpen `menuType`). Command: `.setreply 1..9`.
 * (type 9 = katalog, dulu type 10 · type 9 lama "group invite" DIHAPUS 2026-12-15)
 *
 * DESIGN: tiap TYPE punya metadata/konstribusi SENDIRI:
 *   case 1 → defaultReply       = {}                    (quoted biasa)
 *   case 2 → forwardedManyTime  = { isForwarded, forwardingScore 999 }
 *   case 3 → kontenLinkPreview()  → pesan `extendedTextMessage` yg bawa
 *             LINK PREVIEW ASLI (matchedText/title/description/jpegThumbnail) —
 *             pola sama persis kayak rss.js. Kartu link = botLink + linkName.
 *   case 4 → kontenNewsletterForward() → pesan `extendedTextMessage` +
 *             contextInfo.forwardedNewsletterMessageInfo (newsletterId/Name)
 *             + isForwarded + forwardingScore 999 + forwardOrigin 0, jadi
 *             tampil "Diteruskan berkali-kali dari saluran 🌱 Lain Iwakura".
 *   case 5 → kontenLinkPreview() dgn URL **config.json community.linkch**
 *             (link saluran) + foto SHUFFLE — dulu kartu newsletterAdminInvite.
 *   case 6 → kontenDocument()       → `documentMessage` palsu: mimetype jpg,
 *             foto SHUFFLE jadi thumbnail, fileLength 1 TB, dan NAMA FILE +
 *             title IKUT NAMA BOT (config.ConfigBot.Bot.Name).
 *   case 7 → kontenOrder()          → `orderMessage` (bubble ORDER, pola sama
 *             kayak notif level-up): itemCount = TOTAL FITUR bot, HARGA 0,
 *             thumbnail foto SHUFFLE, orderTitle = nama bot.
 *   case 8 → kontenVcard()          → teks reply + quotedMessage vCard yang
 *             di-atribusikan ke WHATSAPP (participant 0@s.whatsapp.net, stanzaId
 *             = id pesan yg eksekusi command, tanpa status@broadcast)
 *             + metadata "diteruskan dari saluran" (newsletter, score 1).
 *   case 9 → kontenCatalog()       → linkpreview kartu KATALOG pakai nomor
 *             BOT (`https://wa.me/c/<PairingNumber>`) + title = nama bot,
 *             description = "Total <cmd> Commands".
 *             (DULU type 10; type 9 lama = group invite, DIHAPUS 2026-12-15.)
 *   case 11 → kontenEventInvite()  → `eventInviteMessage` (kartu UNDANGAN EVENT).
 *             TEMUAN dari penemu: foto preview HARUS rasio **16:9 (1086x611)**,
 *             selain itu ga kelihatan → makanya thumb dipaksa 1086x611.
 *             Butuh stanza `<meta context_source="event_invitation">` + `<biz>`
 *             (customNodes) biar server mau nampilin; tanpa itu ga muncul.
 *
 * Foto shuffle: type 3, 6, 7, 10. Type 5 (newsletter invite) dan type 9
 * (group invite) TANPA foto.
 *
 * Data buat type 3-5 diambil dari config.json → ConfigBot.`community`:
 *   { botLink, linkName, newsletterId, newsletterName }
 * (fallback ke top-level `community` kalau ditaruh di root)
 *
 * Pemakaian:
 *   • `msg.reply(text)`            → otomatis ngikut tipe aktif (plugin ga usah edit)
 *   • `...msg.opsiReply({ ... })`  → buat plugin yg kirim manual
 *   • AIRich (messagebuilder)      → forwardingScore ikut skorForwardAktif()
 */
import { randomBytes } from 'node:crypto'
import { getConfig, saveConfig } from './session-config.js'
import { logError } from "./log.js"
import { cleanId } from "./lid-cache.js"
import { commands as daftarCommands } from './commandLoader.js'
import { pathAset, dirShuffle } from '../function/asset.js'

/** skor forward "diteruskan berkali-kali" (type 2 & 4) */
export const SKOR_FORWARD = 999

// ── metadata per type ──────────────────────────────────────────────────────
/** TYPE 1 — reply biasa/kosong: cuma quote, tanpa metadata tambahan */
export const defaultReply = {}

/** TYPE 2 — "diteruskan berkali-kali" (forwarded many times) */
export const forwardedManyTime = {
    isForwarded: true,
    forwardingScore: SKOR_FORWARD
}

/** data komunitas dari config.json (`ConfigBot.community`) */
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
 * PENTING: ukurannya dipaksa KECIL (<= 16 KB) — thumbnail gede bikin WA
 * ga nampilin gambarnya / kartu ga kerender.
 * Dipakai SEMUA type reply yg punya field gambar (3, 5, 6).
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

// ── Cache thumbnail buat QUOTE design (opsiReply sinkron) ─────────────────
// Quote design tipe 6/7/9/10 butuh thumbnail JPEG (document/orderMessage),
// sedangkan opsiReply() WAJIB sinkron. Jadi thumbnail di-prewarm async sekali
// (dipanggil socket.js setelah loadCommands + lazy trigger kalau cache kosong)
// lalu diambil acak secara sinkron dari pool. Gagal/kosong → quote tanpa
// thumbnail (tetap terkirim).
const CACHE_THUMB_QUOTE = {
    doc: [],
    order: [],
    dibuat: 0,
    jalan: false
}
const UMUR_THUMB_QUOTE_MS = 10 * 60 * 1000
const ISI_POOL_THUMB = 3

export async function prewarmReplyType({ paksa = false } = {}) {
    if (CACHE_THUMB_QUOTE.jalan) return CACHE_THUMB_QUOTE
    if (!paksa && CACHE_THUMB_QUOTE.dibuat
        && Date.now() - CACHE_THUMB_QUOTE.dibuat < UMUR_THUMB_QUOTE_MS) {
        return CACHE_THUMB_QUOTE
    }
    CACHE_THUMB_QUOTE.jalan = true
    try {
        const doc = []
        const order = []
        for (let i = 0; i < ISI_POOL_THUMB; i++) {
            const [d, o] = await Promise.all([thumbShuffle(240, 240), thumbShuffle(300, 300)])
            if (d) doc.push(d)
            if (o) order.push(o)
        }
        if (doc.length) CACHE_THUMB_QUOTE.doc = doc
        if (order.length) CACHE_THUMB_QUOTE.order = order
        CACHE_THUMB_QUOTE.dibuat = Date.now()
    } catch {
        // fallback tanpa thumbnail
    } finally {
        CACHE_THUMB_QUOTE.jalan = false
    }
    return CACHE_THUMB_QUOTE
}

function thumbQuoteSync(jenis) {
    const daftar = CACHE_THUMB_QUOTE[jenis] ?? []
    const basi = !daftar.length
        || (Date.now() - CACHE_THUMB_QUOTE.dibuat > UMUR_THUMB_QUOTE_MS)
    if (basi && !CACHE_THUMB_QUOTE.jalan) void prewarmReplyType({ paksa: true })
    if (!daftar.length) return null
    return daftar[Math.floor(Math.random() * daftar.length)]
}

/**
 * TYPE 3 — pesan MANUAL bawa LINK PREVIEW asli (bukan externalAdReply).
 * Bentuknya sama kayak rss.js: extendedTextMessage + matchedText/title/
 * description/previewType/jpegThumbnail → WA render kartu preview link.
 */
export async function kontenLinkPreview(teks, community = communityInfo(), urlPaksa = '') {
    const url = String(urlPaksa || community.botLink || 'https://whatsapp.com').trim()
    const thumb = await thumbShuffle(320, 320)
    const isi = String(teks ?? '').trim()
    // WA cuma mau bikin link preview kalau LINK-NYA ADA DI TEKS.
    // Link ditaruh PALING ATAS + langsung \n → preview kebentuk, teks asli
    // mulai baris berikutnya (link-nya ga nyampur sama isi pesan).
    const text = isi.includes(url) ? isi : `${url}\n${isi}`
    return {
        extendedTextMessage: {
            text,
            matchedText: url,
            canonicalUrl: url,
            title: community.linkName || 'Bot',
            description: community.newsletterName || '',
            previewType: 0,
            ...(thumb ? { jpegThumbnail: thumb, thumbnailWidth: 320, thumbnailHeight: 320 } : {})
        }
    }
}

/**
 * TYPE 4 — "diteruskan berkali-kali DARI NEWSLETTER/saluran".
 * contextInfo-nya SENGAJA ditaruh langsung di dalam pesan (extendedTextMessage)
 * biar zapo ga buang field proto yg ga dikenal (poll/resend lama) — plus
 * messageContextInfo.messageSecret kayak pesan relay asli.
 */
export function kontenNewsletterForward(teks, community = communityInfo()) {
    // CATATAN: field contextInfo di sini WAJIB LANGSUNG (bukan dibungkus `raw`)
    // karena `raw` cuma di-expand di jalur OPTIONS (buildContextInfoProto),
    // sedangkan contextInfo yang nempel di KONTEN dikirim apa adanya.
    return {
        extendedTextMessage: {
            text: String(teks ?? ''),
            previewType: 0,
            contextInfo: {
                mentionedJid: [],
                groupMentions: [],
                statusAttributions: [],
                forwardingScore: 1,
                isForwarded: true,
                forwardedNewsletterMessageInfo: {
                    newsletterJid: community.newsletterId,
                    serverMessageId: Math.floor(Math.random() * 90000) + 1000,
                    newsletterName: community.newsletterName
                },
                forwardOrigin: 0
            }
        },
        messageContextInfo: {
            threadId: [],
            messageSecret: randomBytes(32)
        }
    }
}

/** batas ukuran file palsu buat type 6 (document) = 1 TB */
export const UKURAN_FILE_1TB = 1024 ** 4

/** masa berlaku invite admin newsletter (7 hari, dalam DETIK) */
export const MASA_INVITE_DETIK = 7 * 24 * 60 * 60

/**
 * TYPE 5 — kartu INVITE ADMIN NEWSLETTER (`newsletterAdminInviteMessage`).
 * Field: newsletterJid + newsletterName (dari config `community`), caption =
 * teks reply, jpegThumbnail = foto SHUFFLE, inviteExpiration = now + 7 hari.
 * Dikirim sebagai raw proto (zapo passthrough, tanpa upload).
 */
export async function kontenNewsletterAdminInvite(teks, community = communityInfo()) {
    return {
        newsletterAdminInviteMessage: {
            newsletterJid: community.newsletterId,
            newsletterName: community.newsletterName,
            caption: String(teks ?? ''),
            inviteExpiration: String(Math.floor(Date.now() / 1000) + MASA_INVITE_DETIK)
        }
    }
}

/**
 * TYPE 6 — DOCUMENT MESSAGE palsu: mimetype `image/jpeg`, thumbnail foto
 * SHUFFLE, ukuran file `fileLength` = **1 TB** (biar kelihatan gede banget).
 * Caption = teks reply.
 */
export async function kontenDocument(teks, community = communityInfo()) {
    const thumb = await thumbShuffle(240, 240)
    const sha = () => randomBytes(32)
    // WA cuma mau NAMPILIN bubble document kalau field media-nya "kelihatan
    // valid" (mediaKey/fileSha/dll). Isinya palsu — jadi dokumentnya muncul
    // di chat (ukuran 1 TB, thumbnail shuffle) tapi kalau diklik ga bisa
    // di-download. Itu memang tujuan "document palsu"-nya.
    const bot = namaBot()
    return {
        documentMessage: {
            mimetype: 'image/jpeg',
            // owner: nama dokumen CUKUP NAMA BOT — tanpa slug & tanpa simbol (. ! ? dll)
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

/**
 * TYPE 7 — `orderMessage` (bubble ORDER, pola SAMA kayak notif level-up di
 * lib/handler/levelup.js). Isinya: quantity (`itemCount`) = TOTAL FITUR bot,
 * harga 0 (`totalAmount1000: 0`), thumbnail = foto SHUFFLE, title = nama bot.
 */
export async function kontenOrder(teks, community = communityInfo(), jid = '') {
    const thumb = await thumbShuffle(300, 300)
    const bot = namaBot()
    return {
        orderMessage: {
            itemCount: await totalFitur(),
            status: 1,
            surface: 1,
            message: String(teks ?? ''),
            orderTitle: bot,
            sellerJid: jid || community.newsletterId || '',
            token: slugNama(bot),
            totalAmount1000: 0,
            totalCurrencyCode: 'IDR',
            ...(thumb ? { thumbnail: thumb } : {})
        }
    }
}

/**
 * TYPE 8 — seolah me-REPLY vCard, tapi quotedMessage di-atribusikan ke
 * WHATSAPP (participant 0@s.whatsapp.net, di-override juga di level opsi
 * lewat opsiReply supaya menang atas quote asli) — jadi header quoted
 * nunjuk "WhatsApp", bukan "You"/pengirim asli.
 * stanzaId = id PALSU (random hex), BUKAN id pesan asli (owner 19 Des): kalau
 * stanzaId asli dipakai, design quoted-nya hilang & klik quoted gagal highlight.
 * TANPA remoteJid status@broadcast.
 * contextInfo ikut bawa metadata forward: "diteruskan dari saluran"
 * (forwardedNewsletterMessageInfo dari config `community`) + isForwarded +
 * forwardingScore 1 — tampil "Diteruskan dari saluran 🌱 Lain Iwakura" (sekali,
 * bukan "berkali-kali" ala type 2/4 yang score 999).
 */
export function kontenVcard(info = {}, community = communityInfo()) {
    const nama = String(info.pushName || '').trim() || 'User'
    const angka = String(info.senderNumber || info.senderBare || '').replace(/\D/g, '')
    const waid = angka || String(info.senderBare || '').replace(/\D/g, '')
    const vcard = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `N:;${nama};;;`,
        `FN:${nama}`,
        `TEL;type=Mobile;waid=${waid}:+${waid}`,
        'END:VCARD'
    ].join('\n')
    const stanzaId = randomBytes(5).toString('hex')
    return {
        extendedTextMessage: {
            text: String(info.teks ?? ''),
            contextInfo: {
                stanzaId,
                participant: '0@s.whatsapp.net',
                quotedMessage: {
                    contactMessage: { displayName: nama, vcard }
                },
                quotedType: 0,
                isForwarded: true,
                forwardingScore: 1,
                forwardedNewsletterMessageInfo: {
                    newsletterJid: community.newsletterId,
                    serverMessageId: Math.floor(Math.random() * 90000) + 1000,
                    newsletterName: community.newsletterName
                },
                forwardOrigin: 0
            }
        }
    }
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

/**
 * TYPE 10 — CATALOG: linkpreview kartu katalog WhatsApp.
 * Pakai nomor BOT dari config (PairingNumber).
 */
export async function kontenCatalog(teks, info = {}) {
    const nomor = nomorBot() || NOMOR_CATALOG_DUMMY
    const url = `https://wa.me/c/${nomor}`
    const thumb = await thumbShuffle(320, 320)
    const isi = String(teks ?? '').trim()
    const text = isi.includes(url) ? isi : `${url}\n${isi}`

    // QUOTE-nya dibikin seolah jawaban STATUS GRUP (owner 2026-12-15):
    // participant = JID GRUP, remoteJid = status@broadcast, isi quote = foto
    // + caption (pola sama kayak fake quote di menu type 5, tapi kalau type 5
    // yang di-quote "WhatsApp", di sini GRUP-nya sendiri).
    const jid = String(info?.jid ?? '')
    const diGrup = /@g\.us$/i.test(jid)

    // Bentuk QUOTE niru payload REFERENSI owner (crm-20261214001539.txt):
    //   • participant = pengirim pesan (lid/nomor)  → nama yg muncul di quote
    //   • quotedMessage = TEKS COMMAND yg diketik user, TAPI dibungkus
    //     `imageMessage` + jpegThumbnail supaya FOTONYA keliatan di quote
    //     (kalau cuma extendedTextMessage, thumbnail diabaikan WA = "fotonya mana?")
    //   • remoteJid = NEWSLETTER (config community.newsletterId) + isForwarded
    //     + forwardingScore 99 + forwardedNewsletterMessageInfo = "reply grup"
    //     ala referensi.
    const kom = communityInfo()
    const teksQuote = String(info?.teksCommand ?? isi ?? '').trim() || isi
    const participantQuote = info?.senderLid
        ? `${cleanId(info.senderLid)}@lid`
        : (info?.senderBare ? `${cleanId(info.senderBare)}@s.whatsapp.net` : '')
    const quoteGrup = diGrup
        ? {
            mentionedJid: [],
            groupMentions: [],
            statusAttributions: [],
            experienceIds: [],
            sourceExperienceIds: [],
            // DISAMAKAN PERSIS menu type 5: stanzaId 10 hex, participant
            // '0@s.whatsapp.net' (bukan jid pengirim — ini yg beda dari versi gw)
            stanzaId: randomBytes(5).toString('hex'),
            participant: '0@s.whatsapp.net',
            // KUNCI FOTO DI QUOTE (dari menu type 5): quotedMessage-nya
            // **orderMessage** yang punya field `thumbnail` (buffer JPEG 300x300).
            // imageMessage/extendedTextMessage + jpegThumbnail DIABAIKAN WA.
            quotedMessage: {
                orderMessage: {
                    orderId: String(Math.floor(Math.random() * 1e16)).padStart(16, '0'),
                    thumbnail: thumb,
                    itemCount: await totalFitur(),
                    status: 1,
                    surface: 1,
                    message: teksQuote,
                    orderTitle: namaBot(),
                    sellerJid: `${nomorBot() || NOMOR_CATALOG_DUMMY}@s.whatsapp.net`,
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
            },
            mentionedJid: participantQuote ? [participantQuote] : [],
            remoteJid: kom.newsletterId || 'status@broadcast',
            forwardingScore: 99,
            isForwarded: true,
            ...(kom.newsletterId
                ? {
                    forwardedNewsletterMessageInfo: {
                        newsletterJid: kom.newsletterId,
                        serverMessageId: Math.floor(Math.random() * 9999) + 1,
                        newsletterName: kom.newsletterName || namaBot()
                    }
                }
                : {})
        }
        : null

    return {
        extendedTextMessage: {
            text,
            matchedText: url,
            canonicalUrl: url,
            title: namaBot(),
            description: `Total ${await totalFitur()} Commands`,
            previewType: 0,
            ...(thumb ? { jpegThumbnail: thumb, thumbnailWidth: 320, thumbnailHeight: 320 } : {}),
            ...(quoteGrup ? { contextInfo: quoteGrup } : {})
        }
    }
}

/**
 * TYPE 9 — GROUP INVITE (`groupInviteMessage`).
 * Link-nya DUMMY (bukan kode invite grup asli) dan TANPA foto.
 * Cuma di grup; di private chat balikin null → reply teks biasa.
 */
export async function kontenGroupInvite(teks, info = {}) {
    const { jid } = info
    if (!jid || !/g\.us$/i.test(jid)) return null
    const nama = namaBot()
    const caption = `Total ${await totalFitur()} Commands`
    return {
        groupInviteMessage: {
            groupJid: jid,
            inviteCode: LINK_INVITE_DUMMY,
            inviteExpiration: String(Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60),
            groupName: nama,
            caption
        }
    }
}

/** ukuran preview event invite — WAJIB 16:9 (temuan penemu: selain ini ga kelihatan) */
export const UKURAN_EVENT_PREVIEW = { w: 1086, h: 611 }

/**
 * TYPE 11 — UNDANGAN EVENT (`eventInviteMessage`).
 *
 * CATATAN PENTING (hasil ngulik, jangan diubah tanpa bukti baru):
 *  • Foto preview (jpegThumbnail) HARUS **1086x611 (16:9)**. Ukuran lain
 *    (KOTAK 320x320 kayak tipe lain) → gambar TIDAK muncul sama sekali.
 *  • Server cuma NAMPILIN kartu kalau stanza-nya bawa
 *    `<meta context_source="event_invitation">`; kalau ga, pesannya ga dirender
 *    klien. `<biz><quality_control>` cuma formalitas (ikut dikirim).
 *  • Field `coverImageHandle`/`status`/`lastUpdatedTsUsec` yang ada di catatan
 *    penemu TIDAK ADA di proto zapo (proto zapo: eventId, eventTitle,
 *    jpegThumbnail, startTime, caption, isCanceled, endTime, callLink) — dikirim
 *    pun bakal dibuang encoder.
 *  • `caption` di proto = DESKRIPSI event di UI WhatsApp (tidak ada field
 *    `description` terpisah). Param `deskripsi`/`teks` sama-sama masuk ke sini.
 *  • `info.expired` → event sengaja dibuat SUDAH BERAKHIR (startTime & endTime
 *    di masa lalu) supaya kartu tampil sebagai event lampau, bukan undangan
 *    yang bisa di-RSVP / "Add to calendar". Default tetap event aktif (startTime
 *    = sekarang) buat `.cate` type 2.
 *  • BUTTON: eventInviteMessage GA punya slot tombol di proto WA (bukan
 *    interactiveMessage/buttonsMessage). Button cuma bisa nempel kalau
 *    kontennya interactiveMessage — jadi TIDAK digabung. Yang bisa: kartu
 *    event + caption link ("cat" nanti dibuka lewat caption/mention).
 */
export async function kontenEventInvite(teks, info = {}) {
    // Pakai thumbnail khusus kalau di-pass (misal landscape3 untuk catetype), fallback ke thumbShuffle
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
            // proto WA menamai field deskripsi event sebagai `caption`
            caption: String(deskripsi ?? ''),
            startTime: String(mulai),
            ...(selesai != null ? { endTime: String(selesai) } : {}),
            ...(thumb ? { jpegThumbnail: thumb } : {})
        }
    }
}

/**
 * customNodes buat event invite: WAJIB ada `<meta context_source="event_invitation">`
 * biar server/klien mau render kartunya.
 */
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
        nama: 'default',
        singkat: 'reply biasa',
        deskripsi: 'reply quoted biasa (contextInfo kosong)',
        contextInfo: () => defaultReply
    },
    2: {
        id: 2,
        nama: 'forwarded',
        singkat: '"diteruskan berkali-kali"',
        deskripsi: `reply dgn metadata "diteruskan berkali-kali" (score ${SKOR_FORWARD})`,
        contextInfo: () => forwardedManyTime
    },
    3: {
        id: 3,
        nama: 'linkpreview',
        singkat: 'kartu link komunitas',
        deskripsi: 'reply + LINK PREVIEW kartu link komunitas (botLink + linkName)',
        contextInfo: () => ({})
    },
    4: {
        id: 4,
        nama: 'newsletter',
        singkat: 'diteruskan dari saluran',
        deskripsi: `reply "diteruskan berkali-kali DARI NEWSLETTER" (${SKOR_FORWARD})`,
        contextInfo: () => ({})
    },
    5: {
        id: 5,
        nama: 'admininvite',
        singkat: 'kartu invite admin',
        deskripsi: 'reply kartu INVITE ADMIN NEWSLETTER (tanpa foto)',
        contextInfo: () => ({})
    },
    6: {
        id: 6,
        nama: 'document',
        singkat: 'quote dokumen 1 TB',
        deskripsi: 'konten command dipertahankan + quote document 1 TB (thumbnail shuffle) + forwarded saluran',
        contextInfo: () => ({})
    },
    7: {
        id: 7,
        nama: 'order',
        singkat: 'quote bubble order',
        deskripsi: 'konten command dipertahankan + quote order (itemCount total fitur + thumbnail) + forwarded saluran',
        contextInfo: () => ({})
    },
    8: {
        id: 8,
        nama: 'vcard',
        singkat: 'quote WhatsApp',
        deskripsi: 'konten command dipertahankan + quote vCard WhatsApp (0@s.whatsapp.net) + metadata saluran',
        contextInfo: () => ({})
    },
    9: {
        id: 9,
        nama: 'catalog',
        singkat: 'quote order + link katalog',
        deskripsi: 'konten command dipertahankan + linkpreview katalog wa.me/c + quote order + forwarded saluran',
        contextInfo: () => ({})
    },
    10: {
        id: 10,
        nama: 'catalog',
        singkat: 'quote order + link katalog',
        deskripsi: 'konten command dipertahankan + linkpreview katalog wa.me/c + quote order + forwarded saluran',
        contextInfo: () => ({})
    }
}

export const DAFTAR_TYPE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

/** terima angka/string apa aja → 1..6 (invalid → 1) */
export function normalisasiReplyType(v) {
    const n = Number(v)
    return REPLY_TYPES[n] ? n : 1
}

/** tipe yang lagi aktif (config.json ConfigBot top-level `replyType`) */
export function replyTypeAktif() {
    try {
        const cfg = getConfig() ?? {}
        // `replyType` = key TOP-LEVEL (sama kayak menuType); sisanya fallback config lama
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
            cfg.replyType = String(t)   // string top-level, konsisten sama `menuType`
            saveConfig(cfg)
        }
    } catch (err) {
        logError('[replytype] gagal simpan config:', err.message)
    }
    return t
}

/**
 * Metadata contextInfo buat tipe tertentu — SWITCH per case.
 * Type 3 & 4 ga nambah contextInfo (bentuknya dibangun di konten pesan).
 */
export function contextInfoReply(type = replyTypeAktif()) {
    switch (normalisasiReplyType(type)) {
        case 2:
            return forwardedManyTime
        case 4:
            // dulu metadata ini nempel di konten newsletter-forward; sekarang
            // konten command dipertahankan → metadata masuk lewat contextInfo.
            return { isForwarded: true, forwardingScore: SKOR_FORWARD }
        case 3:
        case 5:
        case 6:
            return {}
        case 1:
        default:
            return defaultReply
    }
}

/**
 * Konten pesan KHUSUS buat type 3 & 4 (null = kirim teks biasa).
 * @param {string} teks
 * @param {number} [tipe] default = tipe aktif
 * @returns {Promise<object|null>|object|null}
 */
export function kontenReply(teks, tipe = replyTypeAktif(), jid = '', info = {}) {
    switch (normalisasiReplyType(tipe)) {
        case 3:
            return kontenLinkPreview(teks)
        case 4:
            return kontenNewsletterForward(teks)
        case 5: {
            // TYPE 5 DIUBAH (owner 2026-12-15): dulu kartu `newsletterAdminInvite`,
            // sekarang LINK PREVIEW link saluran dari config.json → community.linkch.
            const kom = communityInfo()
            const link = kom.linkch || `https://whatsapp.com/channel/${kom.newsletterId.replace(/@.*/, '')}`
            return kontenLinkPreview(teks, kom, link)
        }
        case 6:
            return kontenDocument(teks)
        case 7:
            return kontenOrder(teks, communityInfo(), jid)
        case 8:
            return kontenVcard({ ...info, teks }, communityInfo())
        case 9:
            // dulu type 10; type 9 (group invite) DIHAPUS. Quote-nya = status grup.
            return kontenCatalog(teks, { ...info, jid })
        default:
            return null
    }
}

/**
 * Skor forward yg dipakai pesan keluar (dipakai juga sama AIRich/messagebuilder):
 * type 2 & 4 → 999 ("diteruskan berkali-kali"), sisanya 1 (forwarded biasa).
 */
export function skorForwardAktif() {
    const t = replyTypeAktif()
    return t === 2 || t === 4 ? SKOR_FORWARD : 1
}

function idQuotePalsu() {
    return randomBytes(5).toString('hex')
}

/** Ambil teks pesan asli buat isi quote design (caption document/order). */
function teksQuoteDari(q) {
    const isi = teksKontenReply(q?.message)
    if (isi !== null) return isi
    if (typeof q?.text === 'string') return q.text
    return ''
}

/**
 * Quote design TYPE 6 — documentMessage palsu (1 TB + thumbnail shuffle).
 * SINKRON: thumbnail diambil dari cache prewarmReplyType (fallback null).
 */
function quoteDocumentSync(teks) {
    const thumb = thumbQuoteSync('doc')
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

/**
 * Quote design TYPE 7/9/10 — orderMessage (bubble ORDER, pola menu/allmenu:
 * participant 0@s.whatsapp.net + itemCount total fitur + thumbnail shuffle +
 * contextInfo mediaDomainInfo).
 */
function quoteOrderSync(teks) {
    const thumb = thumbQuoteSync('order')
    const bot = namaBot()
    const pn = nomorBot()
    return {
        orderMessage: {
            orderId: String(Math.floor(Math.random() * 1e16)).padStart(16, '0'),
            ...(thumb ? { thumbnail: thumb } : {}),
            itemCount: totalFiturSync(),
            status: 1,
            surface: 1,
            message: String(teks ?? '').trim() || 'All Menu',
            orderTitle: bot,
            sellerJid: pn ? `${pn}@s.whatsapp.net` : '',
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
}

/** Quote design TYPE 8 — contactMessage vCard (header jadi "WhatsApp"). */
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

/**
 * Opsi kirim (buat client.message.send) yg udah bawa quote + metadata tipe.
 * @param {object|null|undefined} quote  key pesan yg di-reply
 * @param {object} [opts]                opsi tambahan (mentions, replyType override, …)
 */
export function opsiReply(quote, opts = {}) {
    const { replyType, quote: quoteDariOpts, ...rest } = opts ?? {}
    const tipe = normalisasiReplyType(replyType ?? replyTypeAktif())
    const ctx = contextInfoReply(tipe)
    // QUOTE ARGUMEN MENANG: `rest.quote` (mis. dari opts command) tidak boleh
    // menimpa quote pesan yang di-reply. Kalau argumen kosong, baru pakai
    // quote dari opts sebagai fallback.
    const q = quote ?? quoteDariOpts
    const hasil = q ? { ...rest, quote: q } : { ...rest }

    // QUOTE DESIGN (owner 3 Jan): SEMUA tipe pakai stanzaId/id random (id
    // pesan asli bikin design quote hilang / klik quote gagal). Tipe 6/7/8/9/10
    // juga GANTI quotedMessage-nya jadi design palsu (document/order/vCard) —
    // kalau tetap pakai pesan asli, WA cuma render quotedMessage biasa.
    if (q && typeof q === 'object') {
        const teksQuote = teksQuoteDari(q)
        const { _vc, ...sisa } = q
        let pesanPalsu = null
        if (tipe === 6) pesanPalsu = quoteDocumentSync(teksQuote)
        else if (tipe === 7 || tipe === 9 || tipe === 10) pesanPalsu = quoteOrderSync(teksQuote)
        else if (tipe === 8) pesanPalsu = quoteVcardSync(_vc)
        if (pesanPalsu) {
            hasil.quote = {
                id: idQuotePalsu(),
                participant: '0@s.whatsapp.net',
                message: pesanPalsu
            }
        } else {
            hasil.quote = { ...sisa, id: idQuotePalsu() }
        }
    }

    let gabung = { ...(rest.contextInfo ?? {}), ...ctx }
    // Tipe ber-design (3..11): metadata "diteruskan dari saluran" (sekali,
    // score 1; tipe 4 tetap "berkali-kali" score 999).
    if (tipe >= 3 && tipe <= 11) {
        gabung = {
            ...gabung,
            isForwarded: gabung.isForwarded ?? true,
            forwardingScore: tipe === 4
                ? (gabung.forwardingScore ?? SKOR_FORWARD)
                : (gabung.forwardingScore ?? 1)
        }
    }
    // SEMUA tipe ber-design (3,4,5,6,7,8,9,10,11): metadata "diteruskan dari
    // saluran" ditempel di CONTEXTINFO lewat `raw` — jadi pesan MEDIA (stiker,
    // foto, video, audio) tetap dapat design walau tidak bisa bawa linkpreview.
    // `quotedType: 0` (EXPLICIT) wajib biar quote dirender sebagai quote eksplisit.
    // (Owner 19 Des: "command yg ga bisa di satuin misal sticker ga bisa
    // linkpreview, cukup skip linkpreview-nya".)
    if (tipe !== 1 && tipe !== 2) {
        const c = communityInfo()
        gabung = {
            ...gabung,
            raw: {
                ...(gabung.raw ?? {}),
                forwardedNewsletterMessageInfo: {
                    newsletterJid: c.newsletterId,
                    serverMessageId: Math.floor(Math.random() * 90000) + 1000,
                    newsletterName: c.newsletterName
                },
                forwardOrigin: 0,
                quotedType: 0
            }
        }
    }
    if (Object.keys(gabung).length) hasil.contextInfo = gabung

    return hasil
}

/**
 * Ambil teks dari konten command kalau kontennya bertipe teks.
 * Konten non-teks (media, interactive, dokumen, event, dll) → null.
 */
export function teksKontenReply(konten) {
    if (typeof konten === 'string') return konten
    if (!konten || typeof konten !== 'object') return null
    if (typeof konten.text === 'string' && (konten.type === 'text' || konten.type === undefined)) return konten.text
    if (typeof konten.conversation === 'string') return konten.conversation
    if (typeof konten.extendedTextMessage?.text === 'string') return konten.extendedTextMessage.text
    return null
}

/**
 * commandReplyType — dekorasi reply NON-DESTRUKTIF (permintaan owner 2 Jan 2027).
 *
 * Dulu `msg.reply()` memanggil `kontenReply()` yang MENIMPA konten command
 * (document/order/vcard/catalog) dan malah menghilangkan quote. Sekarang:
 *  • KONTEN COMMAND SELALU DIPERTAHANKAN apa adanya.
 *  • QUOTE ASLI selalu ada dan ikut tipe reply (opsiReply).
 *  • Tipe 3, 5, 9, 10 hanya menambah `linkPreview` (previewType 1 = large,
 *    gambar bawaan link — TANPA thumbnail custom) untuk konten teks yang belum
 *    punya linkPreview sendiri. Tipe 9/10 = kartu katalog wa.me/c nomor bot.
 *  • Tipe 1/2/4/6/7/8: cukup metadata lewat opsiReply (forwarded/newsletter,
 *    quote design). Tidak ada lagi penggantian konten jadi dokumen/order/vcard.
 *
 * @param {string|object} konten  konten command (string teks / proto / typed content)
 * @param {object|null} quote     key pesan yang di-reply (quoteKey)
 * @param {object} [opts]         opsi kirim tambahan (mentions, contextInfo, replyType, …)
 * @returns {{konten: string|object, opsi: object}}
 */
export function commandReplyType(konten, quote, opts = {}) {
    const { replyType, ...rest } = opts ?? {}
    const tipe = normalisasiReplyType(replyType ?? replyTypeAktif())
    const opsi = opsiReply(quote, { ...rest, replyType: tipe })

    if (tipe === 3 || tipe === 5 || tipe === 9 || tipe === 10) {
        const teks = teksKontenReply(konten)
        if (teks !== null) {
            const kom = communityInfo()
            let url, title, description
            if (tipe === 3) {
                url = String(kom.botLink || 'https://whatsapp.com').trim()
                title = kom.linkName || namaBot()
                description = String(kom.newsletterName || '').slice(0, 300)
            } else if (tipe === 5) {
                url = String(kom.linkch || (kom.newsletterId
                    ? `https://whatsapp.com/channel/${kom.newsletterId.replace(/@.*/, '')}`
                    : 'https://whatsapp.com')).trim()
                title = kom.linkName || kom.newsletterName || namaBot()
                description = String(kom.newsletterName || kom.linkName || '').slice(0, 300)
            } else {
                // 9/10: katalog WhatsApp nomor bot
                const nomor = nomorBot() || NOMOR_CATALOG_DUMMY
                url = `https://wa.me/c/${nomor}`
                title = namaBot()
                description = `Total ${totalFiturSync()} Commands`
            }
            const linkPreview = {
                matchedText: url,
                previewType: 1,
                title,
                description
            }
            if (typeof konten === 'string') {
                return { konten: { type: 'text', text: konten, linkPreview }, opsi }
            }
            if (konten?.type === 'text' && typeof konten.text === 'string') {
                // command sudah punya linkPreview sendiri → jangan ditimpa
                if (konten.linkPreview === undefined) return { konten: { ...konten, linkPreview }, opsi }
                return { konten, opsi }
            }
            if (typeof konten?.conversation === 'string') {
                return { konten: { type: 'text', text: konten.conversation, linkPreview }, opsi }
            }
            if (typeof konten?.extendedTextMessage?.text === 'string') {
                const ext = konten.extendedTextMessage
                if (ext.matchedText === undefined) {
                    return {
                        konten: {
                            extendedTextMessage: {
                                ...ext,
                                matchedText: url,
                                canonicalUrl: url,
                                title,
                                description,
                                previewType: 1
                            }
                        },
                        opsi
                    }
                }
                return { konten, opsi }
            }
        }
    }

    return { konten, opsi }
}

// ── AUTO-DETECT konten yang TIDAK bisa ditempeli quote/meta reply ──────────
// Sebagian pesan WA tidak mendukung contextInfo (quote + forwarded newsletter)
// sama sekali atau malah rusak kalau dipaksa (mis. stiker pack + forward dari
// saluran). Konten di bawah ini DIKIRIM APA ADANYA tanpa quote/meta.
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

/**
 * true = konten boleh/tahan ditempeli quote + metadata replytype lewat
 * contextInfo. false = kontrol/teknis atau stiker pack yang tidak kompatibel.
 */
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
