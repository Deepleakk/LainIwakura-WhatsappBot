/**
 * sticker.js — helper BERSAMA metadata sticker (SATU sumber).
 *
 * Dulu `getStickerDefaults()` di-copy di 3 command (canvas/sticker.js,
 * search/stickerly.js, search/pinpack.js) dan di sticker.js dipanggil 2x —
 * sekarang semua nempel ke sini biar default config gak beda-beda.
 *
 * Format argumen (.sticker / .s):
 *   .s packname [packname|author]   → GANTI TOTAL nama pack + author
 *   .s packname [polos]             → ganti nama pack doang (author kosong)
 *   .s packname []                  → packname & author KOSONG TOTAL (tanpa config)
 *   .s [polos|gw]                   → keyword `packname` boleh gak ditulis
 *   .s crop / .s crop 300x300       → tipe sticker
 *   .s full                         → paksa keep aspect ratio
 *   .s circle                       → stiker bulat
 *   .s aud                          → stiker bersuara (audio dari video sumber)
 *
 * MULTI-FLAG: semua flag boleh digabung di depan, urutan bebas:
 *   .s aud crop packname []         → audio + crop + pack/author kosong
 *   .s crop 300x300 aud packname X|Y
 * Flag yang dikenali: aud, crop, crop WxH, full, circle.
 *
 * Keyword `packname` (ato `pack`) di depan cuma penanda, gak masuk nama pack.
 * Bracket `[]` juga opsional — ditulis `.s packname [polos|gw]` ato
 * `.s packname polos|gw` dua-duanya jalan.
 *
 * ATURAN CONFIG: config.json (ConfigBot.Sticker) CUMA kepakai buat `.s` polos
 * tanpa keyword packname sama sekali. Selama keyword `packname`/`pack` ditulis —
 * walau nilainya kosong (`[]`) — config TIDAK ikut nempel (permintaan owner:
 * `.s packname []` harus literally kosong, bukan fallback config).
 */

import { getConfig } from '../handler/session-config.js'
import { logWarn } from '../handler/log.js'

/**
 * Default pack/author SEMUA sticker (`.s`, `.swm`, `.smeme`) = config.json
 * `ConfigBot.Sticker`. `.spackwm` TIDAK nyimpen default — dia cuma ngubah
 * packname sticker yang di-reply. data/stickerpack.json sudah dibuang.
 */

/** literal "\n" (backslash + n) → baris baru beneran (buat watermark multi-baris) */
/**
 * `\n` / `<br>` / `[br]` / `%0a` → baris baru. Dipakai semua input multiline
 * (welcome/goodbye, packname, caption status, dll). ENTER asli dari chat
 * (msg.text) memang udah jadi `\n` — fungsi ini yang ngerapihin yang diketik manual.
 */
export function unescapeNewline(teks) {
    return String(teks ?? '')
        .replace(/\\n/g, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/\[br\]/gi, '\n')
        .replace(/%0a/gi, '\n')
}

/**
 * Ambil `audioMessage` dari StickerMessage SUMBER (stiker bersuara).
 * Stiker bersuara WA = `stickerMessage.audioMessage` + oneof
 * `audio: 'audioMessage'`; dua-duanya wajib ikut kalau stiker dikirim ULANG
 * (mis. `.swm` ganti watermark) — kalau cuma `media` yang dikirim, audionya
 * hilang dan hasilnya jadi stiker biasa.
 *
 * @returns {{audioMessage: object, audio: 'audioMessage'}|null}
 */
export function ambilAudioSticker(stickerMessage) {
    const audioMessage = stickerMessage?.audioMessage
    if (!audioMessage || typeof audioMessage !== 'object') return null
    // `seconds` ikut utuh di dalam audioMessage (jangan dibuang/diubah) —
    // klien pakai field itu buat durasi putar stiker bersuara.
    return { audioMessage, audio: 'audioMessage' }
}

/**
 * Tempel audio stiker sumber ke payload kirim stiker BARU. Payload-nya boleh
 * payload typed zapo ({ type: 'sticker', media }) — field `audioMessage` &
 * `audio` ikut di-spread ke StickerMessage saat encode.
 * @returns {object} payload (objek baru; payload asli tidak diubah)
 */
export function tempelAudioSticker(payload, stickerMessage) {
    const audio = ambilAudioSticker(stickerMessage)
    return audio ? { ...payload, ...audio } : { ...payload }
}

/**
 * Kirim ULANG stiker (hasil crop/watermark) dengan audio tetap menempel.
 *
 * Kenapa tidak cukup payload typed `{ type: 'sticker', media }`: stiker bersuara
 * butuh `stickerMessage.audioMessage` + oneof `audio: 'audioMessage'` dengan
 * field crypto yang LENGKAP. Jalur typed bergantung pada spread internal
 * library, dan audio hasil SALINAN (mediaKey/directPath milik pesan lama)
 * sering tidak bisa diputar penerima. Di sini payload proto dibangun EKSPLISIT
 * dan audionya di-upload ULANG (cara yang sama dengan `.s aud` yang terbukti
 * jalan), dengan fallback memakai field audio sumber kalau upload ulang gagal.
 *
 * @param {object} client
 * @param {string} jid
 * @param {Buffer} stickerBuf webp stiker baru (sudah di-crop + watermark)
 * @param {object|null} sumberSticker StickerMessage sumber (boleh null)
 * @param {object} [opts] diteruskan ke client.message.send (quoted, dsb)
 * @returns {Promise<{audio: boolean, segar: boolean}>}
 */
export async function kirimStickerSimpanAudio(client, jid, stickerBuf, sumberSticker, opts = undefined, ekstra = null) {
    const { uploadMedia, fieldMedia } = await import('./proto-media.js')
    const audio = ambilAudioSticker(sumberSticker)

    // dimensi + status animasi dari header webp, tanpa decode frame
    let dim = {}
    let animasi = true
    try {
        const { jalankanSharp } = await import('../media/sharp-pool.js')
        const md = await jalankanSharp('sharp.metadata', { buffer: stickerBuf })
        dim = { width: md.width, height: md.height }
        if (md.pages && md.pages <= 1) animasi = false
    } catch { /* dimensi opsional */ }

    const upSticker = await uploadMedia(client, stickerBuf, { type: 'sticker', mimetype: 'image/webp' })
    const stickerMessage = fieldMedia(upSticker, {
        mimetype: 'image/webp',
        isAnimated: animasi,
        ...dim,
        stickerSentTs: Date.now()
    })
    // field ekstra dari pemanggil (mis. `premium: 1` buat stiker premium)
    if (ekstra && typeof ekstra === 'object') Object.assign(stickerMessage, ekstra)

    if (!audio) {
        await client.message.send(jid, { stickerMessage }, opts)
        return { audio: false, segar: false }
    }

    const sumber = audio.audioMessage
    const mimetype = sumber.mimetype || 'audio/ogg; codecs=opus'
    const ptt = sumber.ptt !== false
    const seconds = Math.max(1, Math.round(Number(sumber.seconds) || 1))

    let audioFields = sumber
    let segar = false
    try {
        // downloadBytes({ audioMessage }) — resolveMediaPayload mengenali node audio
        const bytes = await client.message.downloadBytes({ audioMessage: sumber })
        if (bytes && bytes.length) {
            const upAudio = await uploadMedia(client, bytes, { type: 'audio', mimetype })
            audioFields = fieldMedia(upAudio, { mimetype, ptt, seconds })
            segar = true
        }
    } catch (err) {
        console.log(`[sticker] audio stiker gagal di-upload ulang (${err?.message ?? err}) → pakai field audio sumber`)
    }

    stickerMessage.audioMessage = audioFields
    stickerMessage.audio = 'audioMessage'
    await client.message.send(jid, { stickerMessage }, opts)
    return { audio: true, segar }
}

/**
 * Cari StickerMessage di dalam objek Message (quoted / raw), termasuk yang
 * dibungkus envelope `audioStickerMessage` / `lottieStickerMessage` /
 * view-once. Dipakai `.swm` supaya audio stiker bersuara tetap kesalin walau
 * quotedMessage-nya masih terbungkus wrapper.
 *
 * @returns {object|null} StickerMessage (bisa kosong {}) atau null
 */
/**
 * Buka PEMBUNGKUS proto → pesan isinya.
 *
 * Kenapa: stiker bersuara sering datang sebagai `audioStickerMessage`, dan
 * media lain bisa dibungkus `viewOnceMessage` / `ephemeralMessage` /
 * `documentWithCaptionMessage`. Kalau deteksi cuma ngecek field TOP-LEVEL
 * (`m.imageMessage`, `m.videoMessage`, `m.stickerMessage`), stiker bersuara
 * kebaca "bukan stiker" → command nolak / kirim ulang jadi stiker BIASA dan
 * audionya hilang.
 *
 * @param {object} pesan Message proto
 * @returns {object} pesan terdalam (atau pesan asli kalau bukan pembungkus)
 */
export function bukaPembungkusMedia(pesan, kedalaman = 0) {
    if (!pesan || typeof pesan !== 'object' || kedalaman > 4) return pesan
    const dalam = pesan.viewOnceMessage?.message
        ?? pesan.viewOnceMessageV2?.message
        ?? pesan.ephemeralMessage?.message
        ?? pesan.documentWithCaptionMessage?.message
        ?? pesan.audioStickerMessage?.message
        ?? pesan.lottieStickerMessage?.message
        ?? null
    return dalam ? bukaPembungkusMedia(dalam, kedalaman + 1) : pesan
}

export function cariStickerMessage(pesan, kedalaman = 0) {
    if (!pesan || typeof pesan !== 'object' || kedalaman > 4) return null
    if (pesan.stickerMessage) return pesan.stickerMessage
    const dalam = pesan.audioStickerMessage?.message
        ?? pesan.lottieStickerMessage?.message
        ?? pesan.viewOnceMessage?.message
        ?? pesan.viewOnceMessageV2?.message
        ?? pesan.ephemeralMessage?.message
        ?? pesan.documentWithCaptionMessage?.message
        ?? null
    return dalam ? cariStickerMessage(dalam, kedalaman + 1) : null
}

export function getStickerDefaults() {
    const cfg = getConfig()?.ConfigBot?.Sticker
    const botName = getConfig()?.ConfigBot?.Bot?.Name || 'Lain Iwakura'
    return {
        packname: cfg?.packname || botName,
        author: cfg?.author || ''
    }
}

// buang bracket pembungkus: "[polos|gw]" → "polos|gw", "[polos]" → "polos"
export function stripBrackets(seg) {
    let s = String(seg ?? '').trim()
    if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1).trim()
    return s
}

/**
 * Parse argumen sticker.
 * Support format: ".s crop packname [nama|author]", ".s packname [nama]",
 *                 ".s crop 300x300", ".s full packname|author"
 * @returns {{ type: 'crop'|'full'|null, cropDim: {w:number,h:number}|null,
 *             packname: string|null, author: string|null }}
 */
/** keyword mode, bukan bagian nama pack: "crop", "crop 300x300", "full", "circle" */
const RE_MODE = /^(crop)(?:\s+(\d+)x(\d+))?$|^(full|circle)$/i

// flag mode/audio yang boleh DIGABUNG di depan argumen (multi-tag).
// Contoh yang harus jalan: `aud crop packname []`, `crop aud X|Y`,
// `crop 300x300 aud packname X|Y`.
const RE_FLAG = /^(aud|crop|full|circle)(?:\s*(\d+)x(\d+))?(?:\s*\|\s*|\s+|$)\s*/i

export function parseStickerArgsLama(raw) {
    let type = null
    let cropDim = null
    let packname = null
    let author = null
    let aud = false
    if (!raw) return { type, cropDim, packname, author, aud }

    let sumber = String(raw).trim()

    // ── 0a) MULTI-FLAG: konsumsi flag dari depan satu per satu (urutan bebas).
    //      `|` setelah flag juga dimakan supaya format lama `crop|nama` tetap jalan.
    for (let i = 0; i < 8; i++) {
        const fm = sumber.match(RE_FLAG)
        if (!fm) break
        const flag = fm[1].toLowerCase()
        if (flag === 'aud') {
            aud = true
        } else {
            type = flag
            if (fm[2] && fm[3]) cropDim = { w: parseInt(fm[2], 10), h: parseInt(fm[3], 10) }
        }
        sumber = sumber.slice(fm[0].length).trim()
    }

    // ── 0b) bungkus `[...]` = nilai eksplisit. `[]` / `[ ]` = eksplisit KOSONG.
    const kosongEksplisit = /^\[\s*\]$/.test(sumber)
    if (!kosongEksplisit && sumber.startsWith('[') && sumber.endsWith(']')) {
        sumber = sumber.slice(1, -1).trim()
    }

    // ── 1) sisa mode setelah bracket (mis. `.s [crop] packname`), pakai regex sama
    let m = sumber.match(RE_FLAG)
    if (m) {
        const flag = m[1].toLowerCase()
        if (flag === 'aud') aud = true
        else {
            type = flag
            if (m[2] && m[3]) cropDim = { w: parseInt(m[2], 10), h: parseInt(m[3], 10) }
        }
        sumber = sumber.slice(m[0].length).trim()
    }

    // ── 2) penanda keyword di awal: `packname`/`pack`/`author`/`publisher`.
    //    Keyword SELALU dibuang kalau memang berdiri sebagai kata utuh (lookahead
    //    `$|space||`), sisanya = nilai packname|author. Versi lama punya
    //    heuristik "bentuk nilai" yang bikin `.s crop aud packname Pack|Author`
    //    salah kebaca (kata "Pack" dianggap keyword `pack`). Sekarang sederhana:
    //    satu keyword, sisanya nilai.
    let adaKwPack = false
    const kw = sumber.match(/^(packname|pack|author|publisher)(?=$|\s|\|)/i)
    if (kw) {
        if (/^(packname|pack)$/i.test(kw[1])) adaKwPack = true
        sumber = sumber.slice(kw[0].length).replace(/^\s*\|\s*/, '').trim()
    }

    // ── 3) mode boleh juga setelah keyword: `.s packname [crop|polos|gw]`
    if (!type) {
        // buka bracket di sini juga (kalau baru ketemu setelah keyword)
        if (sumber.startsWith('[') && sumber.endsWith(']')) sumber = sumber.slice(1, -1).trim()
        m = sumber.match(RE_FLAG)
        if (m) {
            const flag = m[1].toLowerCase()
            if (flag === 'aud') aud = true
            else {
                type = flag
                if (m[2] && m[3]) cropDim = { w: parseInt(m[2], 10), h: parseInt(m[3], 10) }
            }
            sumber = sumber.slice(m[0].length).trim()
        }
    }

    // ── 4) nilai: `packname|author` (split `|` PERTAMA)
    const bersih = unescapeNewline(stripBrackets(sumber)).trim()
    if (kosongEksplisit || (/^\[\s*\]$/.test(sumber) && adaKwPack)) {
        packname = ''
    } else if (bersih !== '') {
        const segments = bersih.split('|').map((seg) => unescapeNewline(stripBrackets(seg)).trim())
        packname = segments[0] ?? ''
        if (segments.length > 1) author = segments[1] ?? ''
    }
    // `.s packname` (keyword tanpa nilai) → eksplisit KOSONG
    if (adaKwPack && packname === null) packname = ''

    return { type, cropDim, packname, author, aud }
}

/**
 * ── SISTEM SUBCOMMAND BARU (permintaan owner 2026-12-13) ──────────────────
 * "absolut" — satu format buat semua: subcommand dipisah `:`, flag pakai `-`,
 * nilai packname/author di dalam `[...]`.
 *
 *   .s -crop300x300:packname[Polos|gw]
 *   .s -aud:crop:packname[X|Y]        ← `-` CUMA di awal
 *   .s -premium            → stiker biasa jadi premium
 *   .s -packprem           → reply sticker pack, semua stikernya jadi premium
 *
 * Aturan: bagian yang diawali `-` = subcommand; sisanya cuma boleh
 * `packname[...]` (atau `pack[...]`/`author[...]`). Bagian ngawur → ERROR JELAS,
 * bukan dianggap nama pack (dulu teks acak bisa masuk jadi packname).
 */
const FLAG_SUB = ['aud', 'crop', 'full', 'circle', 'premium', 'packprem']

export function parseStickerArgsBaru(raw) {
    const hasil = {
        type: null, cropDim: null, packname: null, author: null,
        aud: false, premium: false, packprem: false
    }
    const sumber = String(raw ?? '').trim()
    if (!sumber) return hasil

    for (const bagianAsli of sumber.split(':')) {
        const bagian = bagianAsli.trim()
        if (!bagian) continue

        // packname/author: nerima DENGAN atau TANPA `-` di depan
        // (`-packname[X|Y]` = bentuk yang ditulis di help, `packname[X|Y]` lama).
        const nilaiBracket = /^-?\s*(packname|pack|author|publisher)\s*\[([\s\S]*)\]$/i.exec(bagian)
        if (nilaiBracket) {
            const isiBracket = nilaiBracket[2].trim()
            if (isiBracket === '') { hasil.packname = ''; hasil.author = ''; continue }
            const pisahBracket = isiBracket.split('|').map((x) => unescapeNewline(x).trim())
            hasil.packname = pisahBracket[0] ?? ''
            if (pisahBracket.length > 1) hasil.author = pisahBracket[1] ?? ''
            continue
        }

        // `-` cuma penanda AWAL (permintaan owner: "cukup di awal aja misal
        // -aud:crop"). Segmen berikutnya = flag POLOS tanpa `-`.
        if (bagian.startsWith('-') || !/^(packname|pack|author|publisher)\s*\[/i.test(bagian)) {
            const nama = bagian.replace(/^-/, '').trim().toLowerCase()
            const dim = /^crop(\d+)x(\d+)$/.exec(nama) ?? /^(\d+)x(\d+)$/.exec(nama)
            if (dim) {
                hasil.type = 'crop'
                hasil.cropDim = { w: parseInt(dim[1], 10), h: parseInt(dim[2], 10) }
                continue
            }
            if (nama === 'aud') hasil.aud = true
            else if (nama === 'crop') hasil.type = 'crop'
            else if (nama === 'full') hasil.type = 'full'
            else if (nama === 'circle') hasil.type = 'circle'
            else if (nama === 'premium') hasil.premium = true
            else if (nama === 'packprem') hasil.packprem = true
            else {
                throw new Error(
                    `subcommand \`-${nama}\` nggak dikenal.\n` +
                    `Yang ada: ${FLAG_SUB.map((f) => `-${f}`).join(', ')}, -cropWxH\n` +
                    `Contoh: \`.s -crop300x300:packname[Polos|gw]\``
                )
            }
            continue
        }

        const nilai = /^(packname|pack|author|publisher)\s*\[([\s\S]*)\]$/.exec(bagian)
        if (!nilai) {
            throw new Error(
                `bagian \`${bagian}\` nggak dikenal.\n` +
                `Format: \`-flag:packname[packname|author]\` (nilai packname WAJIB di dalam \`[...]\`)`
            )
        }
        const isi = nilai[2].trim()
        if (isi === '') { hasil.packname = ''; hasil.author = ''; continue }
        const pisah = isi.split('|').map((x) => unescapeNewline(x).trim())
        hasil.packname = pisah[0] ?? ''
        if (pisah.length > 1) hasil.author = pisah[1] ?? ''
    }
    return hasil
}

/**
 * Dispatcher: sintaks BARU dipakai kalau input diawali `-` atau langsung
 * `packname[...]`; selain itu jatuh ke parser LAMA (biar format lama
 * `.s crop 300x300|polos` tetap jalan).
 */
export function parseStickerArgs(raw) {
    const sumber = String(raw ?? '').trim()
    if (!sumber) {
        return { type: null, cropDim: null, packname: null, author: null, aud: false, premium: false, packprem: false }
    }
    // sintaks baru dipakai kalau ada `-` di awal, ada `[...]`, atau ada `:`
    // (pemisah subcommand). Input yang salah bentuk jadi ERROR JELAS, bukan
    // diam-diam dianggap packname.
    if (sumber.startsWith('-') || sumber.includes(':') || /^(packname|pack)\s*\[/i.test(sumber)) {
        return parseStickerArgsBaru(sumber)
    }
    return { premium: false, packprem: false, ...parseStickerArgsLama(sumber) }
}

/**
 * Metadata FINAL: nilai dari user MENIMPA TOTAL nilai config (bukan
 * ditambahin/di-concat).
 *
 * Aturan author & config:
 *   - user nulis packname + author  → dua-duanya dipake
 *   - user nulis PACKNAME DOANG     → author KOSONG (''), config gak nempel
 *   - user nulis packname KOSONG (`[]`) → dua-duanya KOSONG, config gak nempel
 *   - user gak nulis apa-apa        → default config (packname + author)
 */
export function resolveStickerMeta(opts = {}, { fallbackAuthor = '', defaults = null } = {}) {
    const d = defaults || getStickerDefaults()
    // EKSPLISIT = keyword packname ditulis, walau nilainya kosong (`[]`).
    // `!= null` (bukan truthy) biar string kosong tetep kehitung eksplisit.
    const eksplisit = opts.packname != null
    const userPack = eksplisit ? String(opts.packname).trim() : ''
    const userAuthor = opts.author != null ? String(opts.author).trim() : ''

    // ADA keyword packname → default config.json DIPUTUS TOTAL: packname dari
    // user (bisa kosong), author dari user; kalo author gak ditulis → field
    // author KOSONG (config.json gak ikut nempel sama sekali)
    if (eksplisit) return { packname: userPack, author: userAuthor }

    // gak ada keyword packname sama sekali → baru pake default config.json
    return { packname: d.packname, author: d.author || fallbackAuthor }
}
