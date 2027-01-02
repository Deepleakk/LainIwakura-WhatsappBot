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
 *   case 3 → konten teks + linkPreview (matchedText/title/description +
 *             thumbnail LANDSCAPE shuffle) → kartu link botLink + linkName.
 *   case 4 → konten dipertahankan + contextInfo forwarded newsletter
 *             (isForwarded + forwardingScore 999 + forwardedNewsletterMessageInfo)
 *             = "Diteruskan berkali-kali dari saluran 🌱 Lain Iwakura".
 *   case 5 → konten teks + linkPreview URL **config.json community.linkch**
 *             (link saluran), TANPA thumbnail custom.
 *   case 6 → konten TEKS dikonversi ke `documentMessage` palsu (konten):
 *             mimetype jpg, foto SHUFFLE jadi thumbnail, fileLength 1 TB,
 *             caption = teks asli. Quote tetap quote asli.
 *   case 7 → konten TEKS dikonversi ke `orderMessage` (konten): itemCount =
 *             TOTAL FITUR bot, harga 0, thumbnail foto SHUFFLE, message = teks
 *             asli, orderTitle = nama bot. Quote tetap quote asli.
 *   case 8 → konten dipertahankan + quote vCard WhatsApp (participant
 *             0@s.whatsapp.net, stanzaId random) + metadata "diteruskan dari
 *             saluran" (newsletter, score 1).
 *   case 9/10 → konten teks + linkPreview kartu KATALOG nomor BOT
 *             (`https://wa.me/c/<PairingNumber>`) + thumbnail shuffle,
 *             title = nama bot, description = "Total <cmd> Commands".
 *             Quote tetap quote asli. (DULU type 10; type 9 lama group invite
 *             DIHAPUS 2026-12-15.)
 *   case 11 → kontenEventInvite()  → `eventInviteMessage` (kartu UNDANGAN EVENT).
 *             TEMUAN dari penemu: foto preview HARUS rasio **16:9 (1086x611)**,
 *             selain itu ga kelihatan → makanya thumb dipaksa 1086x611.
 *             Butuh stanza `<meta context_source="event_invitation">` + `<biz>`
 *             (customNodes) biar server mau nampilin; tanpa itu ga muncul.
 *
 * Foto shuffle: type 3, 6, 7, 9, 10 (tipe 3/9/10 landscape). Type 5 TANPA foto.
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

/**
 * Thumbnail LANDSCAPE acak dari folder Shuffle buat linkPreview (tipe 3/9/10).
 * Balikin `{ bytes, width, height }` (ukuran aktual ikut turun kalau file
 * kegedean) atau null kalau sharp/aset tidak tersedia.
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

/**
 * Kompatibilitas: dulu dipakai buat prewarm cache thumbnail quote design
 * (opsiReply sinkron). Sekarang design tipe 6/7 ada di KONTEN (async), jadi
 * tidak ada cache yang perlu disiapkan. Fungsi dipertahankan supaya
 * pemanggil lama di socket.js tidak error.
 */
export async function prewarmReplyType() {
    return null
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
    const pn = nomorBot()
    return {
        orderMessage: {
            orderId: String(Math.floor(Math.random() * 1e16)).padStart(16, '0'),
            itemCount: totalFiturSync(),
            status: 1,
            surface: 1,
            message: String(teks ?? ''),
            orderTitle: bot,
            sellerJid: jid || (pn ? `${pn}@s.whatsapp.net` : community.newsletterId || ''),
            token: randomBytes(32).toString('base64'),
            totalAmount1000: 0,
            totalCurrencyCode: 'USD',
            messageVersion: 2,
            contextInfo: {
                mentionedJid: [],
                groupMentions: [],
                statusAttributions: [],
                mediaDomainInfo: { mediaKeyDomain: 2 }
            },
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
        singkat: 'dokumen 1 TB',
        deskripsi: 'konten teks jadi document 1 TB (thumbnail shuffle) + quote asli + forwarded saluran',
        contextInfo: () => ({})
    },
    7: {
        id: 7,
        nama: 'order',
        singkat: 'bubble order',
        deskripsi: 'konten teks jadi bubble order (itemCount total fitur + thumbnail) + quote asli + forwarded saluran',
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
        singkat: 'link katalog',
        deskripsi: 'konten teks + linkpreview katalog wa.me/c (thumbnail shuffle) + quote asli + forwarded saluran',
        contextInfo: () => ({})
    },
    10: {
        id: 10,
        nama: 'catalog',
        singkat: 'link katalog',
        deskripsi: 'konten teks + linkpreview katalog wa.me/c (thumbnail shuffle) + quote asli + forwarded saluran',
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
 * Metadata "diteruskan dari saluran" versi PROTO (field asli contextInfo WA).
 * Ditempel LANGSUNG di contextInfo level KONTEN (raw proto) supaya tetap
 * terkirim walau versi zapo di HP belum mendukung `contextInfo.raw` di opsi.
 */
function metadataForwardKonten(tipe, community = communityInfo(), sumber = null) {
    const info = sumber?.forwardedNewsletterMessageInfo
    return {
        isForwarded: true,
        forwardingScore: tipe === 4 ? SKOR_FORWARD : 1,
        forwardedNewsletterMessageInfo: {
            newsletterJid: info?.newsletterJid ?? community.newsletterId,
            serverMessageId: info?.serverMessageId ?? (Math.floor(Math.random() * 90000) + 1000),
            newsletterName: info?.newsletterName ?? community.newsletterName
        },
        forwardOrigin: 0
    }
}

/**
 * contextInfo lengkap level KONTEN: quote (stanzaId random + participant +
 * quotedMessage asli; tipe 8 vCard WhatsApp dari opsiReply) + metadata
 * forwarded saluran. Dipakai `commandReplyType` untuk semua tipe ber-design.
 */
export function contextInfoKonten(opsi, tipe, community = communityInfo()) {
    const q = opsi?.quote
    const meta = metadataForwardKonten(tipe, community, opsi?.contextInfo?.raw)
    return {
        ...(q?.id ? { stanzaId: q.id } : {}),
        ...(q?.participant ? { participant: q.participant } : {}),
        ...(q?.message ? { quotedMessage: q.message } : {}),
        quotedType: 0,
        ...meta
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
            forwardOrigin: ctx?.forwardOrigin ?? 0,
            quotedType: ctx?.quotedType ?? 0
        }
    }
}

const KUNCI_PROTO_BUKAN_KONTEN = new Set([
    'messageContextInfo', 'senderKeyDistributionMessage',
    'fastRatchetKeySenderKeyDistributionMessage'
])

/**
 * Tempel contextInfo level KONTEN ke konten NON-TEKS tanpa merusak payload.
 * Raw proto → contextInfo di submessage pertama; typed content → field
 * `contextInfo` format input zapo. Konten kontrol (reaction/revoke/dll) skip.
 */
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
    // QUOTE ARGUMEN MENANG: `rest.quote` (mis. dari opts command) tidak boleh
    // menimpa quote pesan yang di-reply. Kalau argumen kosong, baru pakai
    // quote dari opts sebagai fallback.
    const q = quote ?? quoteDariOpts
    const hasil = q ? { ...rest, quote: q } : { ...rest }

    // QUOTE (owner 3 Jan 2027): SEMUA tipe pakai stanzaId/id random (id pesan
    // asli bikin quote kadang ga ke-render). Quote tetap QUOTE ASLI (participant
    // + quotedMessage asli) — design document/order/linkpreview/katalog TIDAK
    // lagi ditaruh di quotedMessage, tapi di KONTEN pesan keluar (lihat
    // commandReplyType). Pengecualian: tipe 8 memang desainnya fake quote vCard
    // WhatsApp (participant 0@s.whatsapp.net).
    if (q && typeof q === 'object') {
        const { _vc, ...sisa } = q
        if (tipe === 8) {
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
 * commandReplyType — dekorasi reply tiap tipe (owner 3 Jan 2027: design HARUS
 * di KONTEN pesan keluar / contextInfo, BUKAN di quotedMessage).
 *
 *  • Quote SELALU quote asli (id random) kecuali tipe 8 (vCard WhatsApp).
 *  • Tipe 3/5/9/10 (konten teks): linkPreview `previewType: 1` + URL WAJIB ada
 *    di teks (di-prepend `url\n` kalau belum ada). Tipe 3/9/10 pakai thumbnail
 *    landscape SHUFFLE; tipe 5 tanpa thumbnail custom. Tipe 9/10 = katalog
 *    `https://wa.me/c/<nomorBot>`.
 *  • Tipe 6 (konten teks): dikonversi ke `documentMessage` palsu 1 TB +
 *    thumbnail shuffle, caption = teks asli.
 *  • Tipe 7 (konten teks): dikonversi ke `orderMessage` (itemCount = total
 *    fitur, harga 0, thumbnail shuffle, message = teks asli).
 *  • Tipe 1/2/4/8: konten tetap; metadata forwarded/newsletter lewat opsiReply.
 *  • Konten NON-TEKS (media, interactive, event, dll) tidak diubah.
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

    // Tipe 1/2: tidak ada design konten (quote biasa / forwarded biasa).
    if (tipe === 1 || tipe === 2) return { konten, opsi }

    const kom = communityInfo()
    // contextInfo level KONTEN: quote + metadata forwarded saluran. Ditaruh
    // LANGSUNG di proto konten (pola lama kontenVcard) supaya header
    // "Forwarded + nama saluran + View channel" tetap tampil di semua versi
    // zapo (tidak bergantung pada dukungan `options.contextInfo.raw`).
    const ctxKonten = contextInfoKonten(opsi, tipe, kom)
    const teks = teksKontenReply(konten)

    // ── tipe 8: quote vCard WhatsApp (participant 0@ + contactMessage) ─────
    if (tipe === 8) {
        if (teks === null) return { konten: tempelContextInfoKonten(konten, ctxKonten), opsi }
        const isi = teksMentahDenganContext(konten, teks, ctxKonten)
        return { konten: isi, opsi }
    }

    // ── tipe 4: "diteruskan berkali-kali dari saluran" (score 999) ─────────
    if (tipe === 4) {
        if (teks === null) return { konten: tempelContextInfoKonten(konten, ctxKonten), opsi }
        return { konten: teksMentahDenganContext(konten, teks, ctxKonten, { previewType: 0 }), opsi }
    }

    // ── tipe 6/7: konten TEKS dikonversi jadi document/order ───────────────
    if (tipe === 6 || tipe === 7) {
        if (teks === null) return { konten: tempelContextInfoKonten(konten, ctxKonten), opsi }
        if (tipe === 6) {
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
        const ord = await kontenOrder(teks, kom, jid || quote?.remoteJid || '')
        return {
            konten: {
                ...ord,
                orderMessage: {
                    ...ord.orderMessage,
                    contextInfo: { ...(ord.orderMessage.contextInfo ?? {}), ...ctxKonten }
                }
            },
            opsi
        }
    }

    // ── tipe 3/5/9/10: linkPreview di konten teks ──────────────────────────
    if (teks === null) return { konten: tempelContextInfoKonten(konten, ctxKonten), opsi }

    // command yang SUDAH punya linkPreview/matchedText sendiri tidak ditimpa,
    // tapi tetap dikasih contextInfo forwarded+quote di level konten.
    if (typeof konten === 'object' && konten) {
        if (konten.type === 'text' && konten.linkPreview !== undefined) {
            const ext = previewKeExtended(konten.text ?? teks, konten.linkPreview)
            return {
                konten: {
                    extendedTextMessage: { ...ext, contextInfo: { ...ctxKonten } },
                    ...(konten.messageContextInfo ? { messageContextInfo: konten.messageContextInfo } : {})
                },
                opsi
            }
        }
        if (typeof konten.extendedTextMessage?.text === 'string'
            && konten.extendedTextMessage.matchedText !== undefined) {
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
    }

    let url, title, description, pakaiThumb = true
    if (tipe === 3) {
        url = String(kom.botLink || 'https://whatsapp.com').trim()
        title = kom.linkName || namaBot()
        description = String(kom.newsletterName || '')
    } else if (tipe === 5) {
        url = String(kom.linkch || (kom.newsletterId
            ? `https://whatsapp.com/channel/${kom.newsletterId.replace(/@.*/, '')}`
            : 'https://whatsapp.com')).trim()
        title = kom.linkName || kom.newsletterName || namaBot()
        description = String(kom.newsletterName || kom.linkName || '')
        pakaiThumb = false
    } else {
        // 9/10: katalog WhatsApp nomor bot
        const nomor = nomorBot() || NOMOR_CATALOG_DUMMY
        url = `https://wa.me/c/${nomor}`
        title = namaBot()
        description = `Total ${totalFiturSync()} Commands`
    }
    description = description.slice(0, 300)

    // WA cuma render kartu preview kalau URL-nya ADA di teks.
    const isi = String(teks ?? '')
    const text = isi.includes(url) ? isi : (isi.trim() ? `${url}\n${isi}` : url)
    const thumb = pakaiThumb ? await thumbShuffleLandscape(640, 360) : null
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
        previewType: 1,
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
