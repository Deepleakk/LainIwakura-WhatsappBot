/**
 * catetype.js — DESIGN tampilan `.cate`, SATU sumber kebenaran.
 *
 * Terpisah TOTAL dari `replytype.js` (owner: "replytype ya sendiri, catetype
 * sendiri, napa digabung").
 *
 * Bedanya sama menu.js: menu pakai registry DESIGNS + `else if` di run().
 * Di sini pola sama & tiap case PUNYA RENDERER SENDIRI, tapi SEMUA case
 * dibangun dari konten dasar yang sama (daftar command per kategori + thumbnail
 * landscape3 300x170):
 *
 *   case 1 → kartu LOCATION + tombol quick_reply (pola asli `.cate`)
 *   case 2 → kartu UNDANGAN EVENT (`eventInviteMessage`, preview 16:9 1086x611)
 *            ⚠️ event invite GA punya slot tombol di proto WA — jadi case 2
 *            memang TANPA tombol (bukan bug). Lihat CATATAN di bawah.
 *
 * Config: config.json top-level `cateType` (diatur `.setcate`, UI mirip
 * `.setmenu`). Kosong → pakai default '1'.
 *
 * KENAPA TIDAK PAKAI replytype: event invite butuh stanza `type="text"`
 * (patch-zapo eventinvite-stanza-text). Nyampur ke replytype bikin setelan
 * reply global keganggu — makanya dipisah dan ditempatkan di sini.
 */
import { randomBytes } from 'node:crypto'
import { getConfig as getConfigCate } from './session-config.js'
import { readFileSync } from 'node:fs'
import { getConfig, saveConfig } from '../handler/session-config.js'
import { kontenEventInvite, nodeEventInvite, UKURAN_EVENT_PREVIEW } from './replytype.js'
import { pathAset } from '../function/asset.js'

/**
 * DESIGN registry `.cate`. ID = nilai config.cateType.
 * Nambah case: tambah entry di sini + branch di `renderCateType()`.
 */
export const CATE_DESIGNS = {
    '3': {
        name: 'Tree + GIF',
        desc: 'desain tree (╭╌╌ ⌜ Kategori ⌟ ╌╼) + GIF header + quote orderMessage + tombol Menu Utama',
        pakaiTombol: true,
        preview: 'gif'
    },
    '1': {
        name: 'Kartu',
        desc: 'kartu LOCATION (preview landscape3) + tombol quick_reply',
        pakaiTombol: true,
        preview: '300x170'
    },
    '2': {
        name: 'Undangan Event',
        desc: 'kartu UNDANGAN EVENT (preview landscape3 16:9) — design ranting daun',
        pakaiTombol: false,
        preview: `${UKURAN_EVENT_PREVIEW.w}x${UKURAN_EVENT_PREVIEW.h}`
    }
}

export const CATE_DEFAULT = '1'

/** isi desain sekarang (fallback ke default kalau config kosong/ngawur) */
export function cateTypeAktif() {
    try {
        const cfg = getConfig() ?? {}
        const raw = String(cfg.cateType ?? cfg.ConfigBot?.cateType ?? '').trim()
        return CATE_DESIGNS[raw] ? raw : CATE_DEFAULT
    } catch {
        return CATE_DEFAULT
    }
}

/** simpan design `.cate` ke config.json (`cateType`) */
export function simpanCateType(id) {
    const v = String(id ?? '').trim()
    if (!CATE_DESIGNS[v]) return { ok: false, alasan: `design "${v}" ga ada (pilihan: ${Object.keys(CATE_DESIGNS).join(', ')})` }
    const cfg = getConfig()
    cfg.cateType = v
    saveConfig(cfg)
    return { ok: true, id: v }
}

/** label ringkas buat balasan/UI */
export const labelCateType = (id) => {
    const d = CATE_DESIGNS[id]
    return d ? `${id} → ${d.name} (${d.desc})` : `${id} → ?`
}

// ─── thumbnail ──────────────────────────────────────────────────────────────
/** gambar landscape buat `.cate` (landscape3 dulu, 1308x736 ≈ 16:9) */
export const THUMB_LANDSCAPE = ['landscape3', 'landscape2', 'landscape1'].map(pathAset)

/** ambil JPEG dari daftar kandidat, ukuran dipaksa `w x h`, ukuran file dikecilin bertahap */
export async function thumbLandscape(w, h, { batasByte = 100 * 1024 } = {}) {
    try {
        const sharp = (await import('sharp')).default
        const src = THUMB_LANDSCAPE.find((p) => { try { readFileSync(p); return true } catch { return false } })
        if (!src) return null
        let cw = w, ch = h
        for (let i = 0; i < 5; i++) {
            const buf = await sharp(readFileSync(src)).resize(cw, ch, { fit: 'cover', position: 'center' }).jpeg({ quality: 80 }).toBuffer()
            if (buf.length <= batasByte) return buf
            cw = Math.round(cw * 0.8)
            ch = Math.round(ch * 0.8)
        }
        return await sharp(readFileSync(src)).resize(w, h, { fit: 'cover' }).jpeg({ quality: 60 }).toBuffer()
    } catch {
        return null
    }
}

// ─── render per case ────────────────────────────────────────────────────────
/**
 * Konten `.cate` sesuai design aktif.
 *
 * @param {string} design  id dari CATE_DESIGNS
 * @param {object} o       { kategori, title, jumlah, daftarCmd, botName, prefix }
 * @returns {Promise<{konten:object, options:object}|null>} null = pakai fallback caller
 */
export async function renderCateType(design, o = {}) {
    const id = CATE_DESIGNS[design] ? design : CATE_DEFAULT
    const { kategori = '', title = '', jumlah = 0, daftarCmd = [], botName = 'Bot', prefix = '.' } = o

    // ── case 1: kartu LOCATION + tombol quick_reply ──────────────────────────
    if (id === '1') {
        const thumb = await thumbLandscape(300, 170)
        return {
            konten: {
                interactiveMessage: {
                    header: {
                        hasMediaAttachment: true,
                        locationMessage: {
                            jpegThumbnail: thumb,
                            name: `┌─────┤⁺₊⊹ ${title} ⊹₊⁺├─────┘`,
                            address: `${jumlah} Command`
                        }
                    },
                    body: { text: `Total ${jumlah} Command` },
                    footer: { text: daftarCmd.join('\n') },
                    nativeFlowMessage: {
                        messageVersion: 1,
                        buttons: [
                            { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'Allmenu 💫', id: `${prefix}allmenu` }) },
                            { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'Back to Menu 🍃', id: `${prefix}menu` }) }
                        ]
                    }
                }
            },
            options: {}
        }
    }


    // ── case 2: kartu UNDANGAN EVENT (design text 6.txt + landscape3) ─────────
    // FOTO: wajib landscape3 (1086x611)
    // DESIGN:
    //   ┌┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┤°.×
    //   ┊ Total: X Commands
    //   ┊ 
    //   ┊🍃╭────────◯°.
    //   ┊🍃├ .cmd1
    //   ...
    //   ┊🍃╰────────◯°.
    //   └┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┤°.×
    if (id === '2') {
        const thumb = await thumbLandscape(UKURAN_EVENT_PREVIEW.w, UKURAN_EVENT_PREVIEW.h)
        const items = daftarCmd.map((cmd) => '┊🍃├ ' + cmd).join('\n')
        const isi = '┌┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┤°.×\n' +
                    '┊ Total: ' + jumlah + ' Commands\n' +
                    '┊ \n' +
                    '┊🍃╭────────◯°.\n' +
                    (items ? items + '\n' : '') +
                    '┊🍃╰────────◯°.\n' +
                    '└┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┤°.×'

        return {
            konten: await kontenEventInvite(isi, { judul: botName, thumbnail: thumb }),
            options: { customNodes: nodeEventInvite() }
        }
    }

    // ── case 3: tree + GIF (assets/video) + quote orderQuote type 5 + offer ──
    if (id === '3') {
        const barisCmd = daftarCmd.map((c) => `┆├ ${c}`).join('\n')
        const teksTree = `╭╌╌ ⌜ ${title} ⌟ ╌╼\n${barisCmd}\n╰╯`

        const nomorBotKatalog = () => {
            try { return getConfigCate()?.ConfigBot?.Bot?.PairingNumber || '' } catch { return '' }
        }
        const komunitas = (() => {
            try { return getConfigCate()?.ConfigBot?.community ?? {} } catch { return {} }
        })()

        // QUOTE = orderQuote dari menu type 5 (orderMessage + thumbnail 300x300)
        const quoteThumb = await thumbLandscape(300, 300)
        const quote = {
            stanzaId: randomBytes(5).toString('hex'),
            participant: '0@s.whatsapp.net',
            quotedMessage: {
                orderMessage: {
                    orderId: String(Math.floor(Math.random() * 1e16)).padStart(16, '0'),
                    thumbnail: quoteThumb,
                    itemCount: jumlah,
                    status: 1,
                    surface: 1,
                    message: title,
                    orderTitle: botName,
                    sellerJid: '',
                    token: randomBytes(32).toString('base64'),
                    totalAmount1000: 0,
                    totalCurrencyCode: 'USD',
                    messageVersion: 2,
                    contextInfo: {
                        mentionedJid: [], groupMentions: [], statusAttributions: [],
                        mediaDomainInfo: { mediaKeyDomain: 2 }
                    }
                }
            },
            mentionedJid: []
        }

        // LIMITED TIME OFFER → nativeFlowMessage.messageParamsJson (bentuk owner)
        const urlPromo = komunitas?.linkch || komunitas?.botLink
            || `https://wa.me/${String(nomorBotKatalog()).replace(/\D/g, '')}`
        const messageParamsJson = JSON.stringify({
            limited_time_offer: {
                text: `${jumlah} command siap dipakai!`,
                url: urlPromo,
                copy_code: `${prefix}${String(title || 'menu').toLowerCase()}`,
                expiration_time: Math.floor(Date.now() / 1000) + 24 * 3600
            }
        })
        const tombolMenu = {
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({ display_text: 'Menu Utama 🍡', id: `${prefix}menu` })
        }

        // GIF dari assets/video → header video gifPlayback
        let headerVideo = null
        try {
            const { readFile } = await import('node:fs/promises')
            const video = await readFile(pathAset('video'))
            const up = await o.client?.message?.upload?.(video, { type: 'video', mimetype: 'video/mp4' })
            if (up?.url) {
                headerVideo = {
                    url: up.url,
                    directPath: up.directPath,
                    mediaKey: up.mediaKey,
                    fileSha256: up.fileSha256,
                    fileEncSha256: up.fileEncSha256,
                    fileLength: video.length,
                    mediaKeyTimestamp: up.mediaKeyTimestamp,
                    mimetype: 'video/mp4',
                    gifPlayback: true,
                    caption: teksTree,
                    contextInfo: quote
                }
            }
        } catch { /* tanpa gif juga jalan */ }

        if (headerVideo) {
            return {
                konten: {
                    interactiveMessage: {
                        header: { hasMediaAttachment: true, videoMessage: headerVideo },
                        body: { text: teksTree },
                        contextInfo: quote,       // quote juga di level pesan
                        nativeFlowMessage: { messageVersion: 1, buttons: [tombolMenu], messageParamsJson }
                    }
                },
                options: {}
            }
        }

        return {
            konten: {
                interactiveMessage: {
                    header: { hasMediaAttachment: false },
                    body: { text: teksTree },
                    contextInfo: quote,
                    nativeFlowMessage: { messageVersion: 1, buttons: [tombolMenu], messageParamsJson }
                }
            },
            options: {}
        }
    }

    return null
}

export default {
    CATE_DESIGNS, CATE_DEFAULT, cateTypeAktif, simpanCateType,
    labelCateType, renderCateType, thumbLandscape, THUMB_LANDSCAPE
}
