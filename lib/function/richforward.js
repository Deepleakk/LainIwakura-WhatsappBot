/**
 * richforward.js — SATU modul buat semua kebutuhan "rich message jalur forwarded".
 *
 * Isinya dua bagian yang dulu kepisah (richmedia.js + forwardedbuilder.js):
 *   1. MEDIA HANDLER — upload ke CDN WA (`uploadRich`), path sandbox penentu gaya
 *      kartu (`jalurFoto`/`jalurAudio`/`jalurVideo`), envelope jarvis
 *      (`buildEnvelope`), sheet HTML (`buatScreenHtml`), tabel (`tabelRich`).
 *   2. BUILDER gaya `messagebuilder` — class `RichForward` dengan
 *      `.addImage/.addVideo/.addAudio/.addTable/.addText/.addSheet/.addProduct/.addDokumen/.send`.
 *
 * Kenapa jalur ini yang dipakai: di klien user HANYA bentuk envelope (`display_text`)
 * yang benar-benar merender media. Bukti device:
 *   • foto + pemutar audio + tabel markdown + sheet "See details" → MUNCUL
 *   • video (`media_type: 'video'`) → MUNCUL (pemutar video 0:20)
 *   • URL publik (catbox/upload.ee) & URL CDN WA mentah di `image.url` → KOTAK HITAM
 *   • kartu produk (`GenAIProductItemCardPrimitive`) → kartu + thumb MUNCUL, TAPI hanya
 *     kalau dikirim SATU STANZA tanpa edit pass (TES Q3). Lewat AIRich (yang meng-edit)
 *     thumb-nya kotak hitam (TES F/P/R).
 * Jadi media SELALU lewat upload + `jarvis-media://<sha256(path)>` + crypto di
 * `mediaDetailsMetadataList` (id = sha256(url)), dan konten teks lewat `display_text`.
 *
 * `messagebuilder.js` (AIRich) TETAP terpisah — dia jalur `sections` (base64 + edit).
 * Jalur forwarded di file ini punya EMPAT bentuk:
 *   1. ENVELOPE (`forwardOrigin: 5`, `passthrough_payload.jarvis_envelope`,
 *      `display_text`): foto/audio/video + teks + tabel `diTeks` + sheet HTML.
 *      Yang dirender klien cuma `display_text`.
 *   2. KARTU (`forwardOrigin: 4`, `unifiedResponse.data` base64, satu stanza):
 *      `addProduct`/`addDokumen` — bentuk TES Q3 yang thumb-nya muncul.
 *   3. SECTIONS (`forwardOrigin: 4`, base64 + `messageSecret` + proof, satu stanza,
 *      TANPA edit pass): semua primitive AIRich (kode, html, source, tip,
 *      metadata, suggest, reels) lewat `addPrimitive()`. Ini yang dipakai kalau
 *      command pindah dari AIRich ke RichForward tanpa kehilangan primitive.
 *   4. GABUNGAN (`forwardOrigin: 4`, base64, satu stanza): kartu produk/dokumen
 *      (`sections`) + foto/audio/video & teks/tabel `diTeks` (`passthrough_payload`
 *      jarvis_envelope) + sheet HTML (`embedded_screens`) sebagai SAUDARA di satu
 *      `richResponseMessage` — dipilih otomatis oleh `payload()` saat kartu
 *      digabung item envelope (menu type 4).
 * Primitive sections keras (kode/html/source/native/dll) tetap nggak bisa
 * digabung dengan foto/audio/video atau tabel `diTeks` — `payload()` melempar Error.
 *
 * Pemakaian:
 *   const rich = new RichForward(client, { title: 'Menu' })
 *   rich.addImage(buffer, { alt: 'Cover' })
 *   rich.addVideo(videoBuffer, { alt: 'Cuplikan' })
 *   rich.addProduct({ title, brand, price, sale_price, url, image: buffer })
 *   rich.addTable([['Name', 'Lain']], { diTeks: true })
 *   rich.addText('Halo!')
 *   rich.addSheet(html, { title: 'Bot Category' })
 *   await rich.send(jid, { quote: msg.key })
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
// Proof ASLI hasil ekstrak payload klien resmi (signature + certificateChain +
// botJid + messageSecret yang berpasangan). Lihat lib/function/meta-proof.js.
import { META_PROOF, META_MESSAGE_SECRET, META_BOT_JID } from './meta-proof.js'
// `forwardingScore` ikut tipe reply aktif — sama dengan AIRich (messagebuilder.js).
import { skorForwardAktif } from '../handler/replytype.js'

/**
 * JSON.stringify dengan karakter non-ASCII (`\u007f-\uffff`) di-escape jadi
 * `\uXXXX` — sama dengan `Toolkit.stringifyEscaped()` AIRich di
 * `messagebuilder.js` (resep gabungan payload yang direplikasi `payloadGabungan`).
 */
const stringifyEscaped = (obj) => JSON.stringify(obj)
    .replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

export { META_PROOF, META_MESSAGE_SECRET, META_BOT_JID }

/** botJid = identitas bot AI yang "meneruskan" pesan (pembuat badge + kartu AI). */
export const BOT_JID = process.env.RICH_BOT_JID || '867051314767696@bot'

/** Gaya pemutar yang tersedia: v1 = pemutar kecil, v2 = kartu podcast. */
export const PEMAIN = { v1: 'v1', v2: 'v2' }

export const sha256hex = (s) =>
    createHash('sha256').update(typeof s === 'string' ? s : Buffer.from(s)).digest('hex')

const b64 = (x) => {
    if (!x) return ''
    if (Buffer.isBuffer(x)) return x.toString('base64')
    if (x instanceof Uint8Array) return Buffer.from(x).toString('base64')
    if (typeof x === 'string') return x
    if (x?.type === 'Buffer' && Array.isArray(x.data)) return Buffer.from(x.data).toString('base64')
    return Buffer.from(x).toString('base64')
}

function toNum(ts) {
    if (ts == null) return Math.floor(Date.now() / 1000)
    if (typeof ts === 'object') {
        if (typeof ts.toNumber === 'function') return ts.toNumber()
        if (ts.low != null) return Number(ts.low)
    }
    const n = Number(ts)
    return Number.isFinite(n) ? n : Math.floor(Date.now() / 1000)
}

export function uuid() {
    const b = randomBytes(16)
    b[6] = (b[6] & 0x0f) | 0x40
    b[8] = (b[8] & 0x3f) | 0x80
    const h = b.toString('hex')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// ─────────────────────────────────────────────────────────────────────────────
// Path sandbox — inilah yang menentukan gaya kartu yang dirender klien
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Path sandbox audio sesuai gaya pemutar yang diminta.
 *
 * v2 = kartu podcast: klien SELALU menggambar ikon mic di kartu itu, artwork/ikon
 * custom TIDAK BISA (TES Z2b device: foto di `podcasts/podcast-track-<stamp>/cover/`
 * tetap nggak muncul). Jadi foto buat v2 harus dikirim sebagai gambar terpisah di luar
 * folder podcast → lihat `jalurFotoBiasa()` + aturan di `prepare()`.
 */
export function jalurAudio(gaya = PEMAIN.v1, stamp = Date.now()) {
    return gaya === PEMAIN.v2
        ? `sandbox://workspace/podcasts/podcast-track-${stamp}/podcast-track.mp3`
        : `sandbox://workspace/your_files/jarvis/track-${stamp}.mp3`
}

/** Path sandbox foto/cover. */
export function jalurFoto(nama = 'cover', stamp = Date.now()) {
    return `sandbox://workspace/podcasts/podcast-track-${stamp}/cover/${nama}.jpg`
}

/** Path sandbox foto di LUAR folder podcast — dipakai kalau pesan juga punya player v2. */
export function jalurFotoBiasa(nama = 'foto', stamp = Date.now()) {
    return `sandbox://workspace/your_files/jarvis/${nama}-${stamp}.jpg`
}

/** Path sandbox video. */
export function jalurVideo(stamp = Date.now(), ext = 'mp4') {
    return `sandbox://workspace/your_files/jarvis/video-${stamp}.${ext}`
}

// ─────────────────────────────────────────────────────────────────────────────
// Media handler
// ─────────────────────────────────────────────────────────────────────────────

/** Buffer | Uint8Array | http(s) URL | data-uri | path lokal → Buffer. */
export async function ambilBuffer(sumber) {
    if (!sumber) throw new Error('sumber kosong')
    if (Buffer.isBuffer(sumber)) return sumber
    if (sumber instanceof Uint8Array) return Buffer.from(sumber)
    if (typeof sumber === 'string') {
        if (/^data:/.test(sumber)) return Buffer.from(sumber.split(',')[1] ?? '', 'base64')
        if (/^https?:\/\//i.test(sumber)) {
            const resp = await fetch(sumber, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                signal: AbortSignal.timeout(15000)
            })
            if (!resp.ok) throw new Error(`HTTP ${resp.status} ${sumber.slice(0, 60)}`)
            return Buffer.from(await resp.arrayBuffer())
        }
        return readFile(sumber)
    }
    throw new Error(`sumber tidak dikenal: ${typeof sumber}`)
}

/**
 * Upload buffer ke CDN WA lalu bungkus jadi "file" envelope.
 * URL-nya `jarvis-media://<sha256(path)>` dan `id` = sha256(url) — pasangan itulah
 * yang dipakai klien untuk mencocokkan media di `mediaDetailsMetadataList`.
 */
export async function uploadRich(client, buffer, {
    jenis = 'image',
    mimetype = 'image/jpeg',
    sandboxPath,
    fileName = null
} = {}) {
    if (!buffer?.length) throw new Error('buffer kosong')
    if (!sandboxPath) throw new Error('sandboxPath wajib')
    if (typeof client?.message?.upload !== 'function') throw new Error('client.message.upload tidak tersedia')

    const TIPE = { image: 'image', audio: 'audio', video: 'video', document: 'document' }
    const opsiUpload = { type: TIPE[jenis] || 'image', mimetype }
    if (fileName) opsiUpload.fileName = fileName
    const up = await client.message.upload(buffer, opsiUpload)
    if (!up?.directPath || !up?.mediaKey) throw new Error(`upload ${jenis} gagal`)

    const mediaUrl = `jarvis-media://${sha256hex(sandboxPath)}`
    return {
        type: jenis,
        path: sandboxPath,
        url: mediaUrl,
        id: sha256hex(mediaUrl),
        size: buffer.length,
        mimetype,
        media: {
            fileSha256: b64(up.fileSha256),
            mediaKey: b64(up.mediaKey),
            fileEncSha256: b64(up.fileEncSha256),
            directPath: up.directPath,
            mediaKeyTimestamp: toNum(up.mediaKeyTimestamp),
            mimetype
        }
    }
}

/**
 * Proof `verificationMetadata` (signature + certificate chain) ala default AIRich:
 * base64 dari material nama + byte acak, panjangnya SAMA dengan payload lapangan.
 * Disalin lokal (bukan `import` messagebuilder.js) supaya modul ini tetap berdiri
 * sendiri. Bentuk inilah yang dipakai TES Q3 waktu kartu produk + thumb-nya muncul.
 */
function proofAcak() {
    const MATERIAL_SIG = 'NIXEL.MessageBuilderV4.7-VerificationSignature.Metadata'
    const MATERIAL_CERT = 'NIXEL.MessageBuilderV4.7-CertificateChain.Metadata'
    const sig = Buffer.from(MATERIAL_SIG)
    const cert = Buffer.from(MATERIAL_CERT)
    return {
        proofs: [{
            version: 1,
            useCase: 1,
            signature: Buffer.concat([sig, randomBytes(64 - sig.length)]).toString('base64'),
            certificateChain: [
                Buffer.concat([cert, randomBytes(684 - cert.length)]).toString('base64'),
                Buffer.concat([cert, randomBytes(892 - cert.length)]).toString('base64')
            ]
        }]
    }
}

const filenameOf = (p) => String(p).split('/').pop()

/** Peta mimetype → ekstensi file (buat `file_extension` GenAIFilePrimitive). */
const EXT_MIME = {
    'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav',
    'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/x-m4a': 'm4a',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/3gpp': '3gp', 'video/quicktime': 'mov',
    'application/pdf': 'pdf', 'text/html': 'html', 'text/plain': 'txt',
    'application/json': 'json', 'application/zip': 'zip'
}

/** Ekstensi file dari nama file/path dulu, lalu fallback ke mimetype. */
function ekstensiFile(item = {}, f = {}) {
    for (const s of [item?.fileName, item?.namaFile, f?.path, f?.fileName]) {
        if (typeof s !== 'string' || !s) continue
        const m = /\.([A-Za-z0-9]{1,8})$/.exec(s.split('/').pop() || '')
        if (m) return m[1].toLowerCase()
    }
    const mime = String(item?.mimetype || f?.mimetype || '').toLowerCase().split(';')[0].trim()
    if (EXT_MIME[mime]) return EXT_MIME[mime]
    if (mime.includes('/')) return mime.split('/')[1].split('+')[0] || 'bin'
    return 'bin'
}

/**
 * Envelope jarvis: metadata tiap file + satu `stream_event_row` berisi markdown
 * `displayText`. Placeholder `![alt](path)` di displayText inilah yang dirender
 * jadi kartu foto / pemutar audio / pemutar video.
 */
export function buildEnvelope(files, displayText) {
    const now = Date.now()
    const file_metadata = {}
    for (const f of files) {
        file_metadata[f.path] = {
            content_hash: f.media.fileSha256,
            encrypted_media: {
                direct_path: f.media.directPath,
                file_enc_sha256_b64: f.media.fileEncSha256,
                file_length: f.size,
                file_sha256_b64: f.media.fileSha256,
                media_key_b64: f.media.mediaKey,
                media_key_timestamp_ms: f.media.mediaKeyTimestamp,
                media_transport: 'mmg',
                media_type: f.type,
                mime_type: f.mimetype
            },
            filename: filenameOf(f.path),
            mime_type: f.mimetype,
            size_bytes: f.size,
            url: f.url
        }
    }
    const msgId = uuid()
    return JSON.stringify({
        envelope_version: 1,
        file_metadata,
        stream_event_row: {
            display_text: displayText,
            display_text_ready: true,
            display_text_updated_at_ms: now,
            event_name: 'message.assistant',
            is_thread: true,
            message_id: 'assistant-msg-' + msgId,
            occurred_at_ms: now,
            parent_agent_id: uuid(),
            payload: {},
            reply_to_message_id: msgId,
            resources: [],
            role: 'assistant',
            seq: 1,
            session_id: uuid(),
            transcript_surface: 'main_chat',
            visibility: 'public'
        }
    })
}

/**
 * Layar HTML native (sheet "See details") — bentuknya sama dengan `AIRich.addNative()`.
 * `height` (mis. 'full') ikut ditulis di JSON screen + container sheet; field ini
 * nggak didokumentasikan WA, jadi klien boleh mengabaikannya.
 */
export function buatScreenHtml(html, {
    title = 'Preview',
    tabHeader = 'Details',
    url = 'https://nixel.dev',
    trustedSources = ['nixel.dev'],
    height,
    idTab = 0
} = {}) {
    const h = height ? String(height) : undefined
    return {
        title: title || 'Preview',
        secondary_screen_id: uuid(),
        ...(h ? { height: h, sheet_height: h, presentation: h } : {}),
        content: [{
            __typename: 'FOAIDNixelButtonSheets',
            ...(h ? { height: h, sheet_height: h, presentation: h } : {}),
            tabs: [{
                id: `tab_${idTab}`,
                tab_header: tabHeader,
                ...(h ? { height: h } : {}),
                sections: [{
                    __typename: 'GenAIUnifiedResponseSection',
                    view_model: {
                        __typename: 'GenAISingleLayoutViewModel',
                        primitive: {
                            __typename: 'GenAIaeacdsnwHtmlPrimitive',
                            payload: html,
                            url,
                            trusted_sources: trustedSources
                        }
                    }
                }],
                step_entries: []
            }]
        }]
    }
}

/**
 * Layar HTML native MULTI-TAB (`FOAIDNixelButtonSheets` dengan >1 tab) — dipakai
 * `kirimRichDokumen` varian kompleks. Tiap tab = satu HTML interaktif sendiri;
 * bentuk tab sama dengan `buatScreenHtml()` (tanpa flag fullscreen, jadi tetap
 * half-sheet "See details" di dalam bubble).
 *
 * @param {Array<{tabHeader?:string, header?:string, title?:string, html?:string, payload?:string}>} tabs
 */
export function buatScreenTabs(tabs = [], {
    title = 'Preview',
    url = 'https://nixel.dev',
    trustedSources = ['nixel.dev'],
    height
} = {}) {
    const daftarTab = (Array.isArray(tabs) ? tabs : [tabs])
        .filter((t) => t && (t.html || t.payload))
    const h = height ? String(height) : undefined
    return {
        title: title || 'Preview',
        secondary_screen_id: uuid(),
        ...(h ? { height: h, sheet_height: h, presentation: h } : {}),
        content: [{
            __typename: 'FOAIDNixelButtonSheets',
            ...(h ? { height: h, sheet_height: h, presentation: h } : {}),
            tabs: daftarTab.map((t, i) => ({
                id: `tab_${i}`,
                tab_header: t.tabHeader ?? t.header ?? t.title ?? `Tab ${i + 1}`,
                ...(h ? { height: h } : {}),
                sections: [{
                    __typename: 'GenAIUnifiedResponseSection',
                    view_model: {
                        __typename: 'GenAISingleLayoutViewModel',
                        primitive: {
                            __typename: 'GenAIaeacdsnwHtmlPrimitive',
                            payload: t.html ?? t.payload,
                            url,
                            trusted_sources: trustedSources
                        }
                    }
                }],
                step_entries: []
            }))
        }]
    }
}

/**
 * Section tabel rich (`GenATableUXPrimitive`) + submessage `messageType: 4`.
 * Catatan: di jalur forwarded klien MENGABAIKAN section tabel (TES D) — yang
 * dirender cuma markdown table di `display_text`, karena itu `addTable(diTeks:true)`.
 */
export function tabelRich(tabel, { hasHeaderRow = true } = {}) {
    const baris = Array.isArray(tabel) ? tabel : []
    if (!baris.length) return null
    const rows = baris.map((r, ri) => ({
        is_header: hasHeaderRow && ri === 0,
        cells: (Array.isArray(r) ? r : [r]).map((c) => String(c ?? ''))
    }))
    return {
        section: {
            view_model: {
                __typename: 'GenAISingleLayoutViewModel',
                primitive: { rows, has_header_row: hasHeaderRow, __typename: 'GenATableUXPrimitive' }
            }
        },
        submessage: {
            messageType: 4,
            tableMetadata: {
                rows: baris.map((r, ri) => ({
                    items: (Array.isArray(r) ? r : [r]).map((c) => String(c ?? '')),
                    isHeading: hasHeaderRow && ri === 0
                }))
            }
        }
    }
}

/** Satu section teks markdown. */
export const textSection = (text) => ({
    view_model: {
        __typename: 'GenAISingleLayoutViewModel',
        primitive: { __typename: 'GenAIMarkdownTextUXPrimitive', text }
    }
})

/** Tabel 2D → markdown table (GFM) untuk `display_text`. */
export function tabelMarkdown(tabel, header = true) {
    const baris = (Array.isArray(tabel) ? tabel : [])
        .filter((r) => Array.isArray(r) && r.length)
        .map((r) => r.map((c) => String(c ?? '').replace(/\|/g, '\\|')))
    if (!baris.length) return ''
    const lebar = Math.max(...baris.map((r) => r.length))
    const rata = baris.map((r) => [...r, ...Array(lebar - r.length).fill('')])
    const kepala = header ? rata[0] : Array(lebar).fill('')
    const isi = header ? rata.slice(1) : rata
    const garis = '| ' + Array(lebar).fill('---').join(' | ') + ' |'
    return [
        '| ' + kepala.join(' | ') + ' |',
        garis,
        ...isi.map((r) => '| ' + r.join(' | ') + ' |')
    ].join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// Layout + kode (bentuknya disamakan AIRich biar hasil porting identik)
// ─────────────────────────────────────────────────────────────────────────────

/** Satu section layout — sama dengan `AIRich.newLayout()`. */
export function layoutRich(nama, data, extra = {}) {
    return {
        ...extra,
        view_model: {
            [Array.isArray(data) ? 'primitives' : 'primitive']: data,
            __typename: `GenAI${nama}LayoutViewModel`
        }
    }
}

const singleRich = (primitive, extra = {}) => layoutRich('Single', primitive, extra)

/** Enum `AIRichResponseCodeHighlightType`: 0 DEFAULT, 1 KEYWORD, 2 METHOD, 3 STR, 4 NUMBER, 5 COMMENT. */
export const HIGHLIGHT_KODE = { DEFAULT: 0, KEYWORD: 1, METHOD: 2, STR: 3, NUMBER: 4, COMMENT: 5 }
export const mapHighlightType = (tipe = 'DEFAULT') => HIGHLIGHT_KODE[tipe] ?? 0

/**
 * Segmentasi kode per tipe token — disalin dari `AIRich.tokenizeCode()` supaya
 * `addCode` menghasilkan `code_blocks` yang identik. Hasil WAJIB concat balik
 * sama kode asli (kalau tidak, section code-nya rusak).
 */
export function tokenizeCode(code) {
    const keywords = new Set([
        'break', 'case', 'catch', 'continue', 'debugger', 'delete', 'do', 'else', 'finally', 'for',
        'function', 'if', 'in', 'instanceof', 'new', 'return', 'switch', 'this', 'throw', 'try',
        'typeof', 'var', 'void', 'while', 'with', 'true', 'false', 'null', 'const', 'let', 'class',
        'import', 'export', 'from', 'async', 'await', 'of', 'extends', 'static', 'undefined'
    ])

    const pattern = new RegExp(
        [
            '\\/\\*[\\s\\S]*?\\*\\/',                               // block comment
            '//[^\\n]*',                                             // line comment
            "([\"'`])(?:\\\\[\\s\\S]|(?!\\1)[^\\\\])*\\1",           // string
            '\\b\\d+(?:\\.\\d+)?\\b',                                // angka
            '\\b[A-Za-z_$][\\w$]*\\b'                                // identifier/keyword
        ].join('|'),
        'g'
    )

    const segments = []
    const push = (content, tipe) => {
        if (!content) return
        const prev = segments[segments.length - 1]
        if (prev && prev.type === tipe) prev.content += content
        else segments.push({ content, type: tipe })
    }

    let last = 0
    let m
    while ((m = pattern.exec(code)) !== null) {
        if (m.index > last) push(code.slice(last, m.index), 'DEFAULT')
        const tok = m[0]
        let tipe = 'DEFAULT'
        if (tok.startsWith('//') || tok.startsWith('/*')) tipe = 'COMMENT'
        else if (tok[0] === '"' || tok[0] === "'" || tok[0] === '`') tipe = 'STR'
        else if (/^\d/.test(tok)) tipe = 'NUMBER'
        else if (keywords.has(tok)) tipe = 'KEYWORD'
        else tipe = code[m.index - 1] === '.' ? 'METHOD' : 'DEFAULT' // ident setelah titik = method call
        push(tok, tipe)
        last = pattern.lastIndex
    }
    if (last < code.length) push(code.slice(last), 'DEFAULT')
    return segments
}

/**
 * Ekstrak `[teks](url)` / citation `[](url)` / latex `[teks|<w>|<h>](url)`
 * dari markdown — disalin dari `Toolkit.extractIE()` AIRich supaya section teks
 * hasil porting identik (termasuk tag `{{NIXEL_...}}` + `inline_entities`).
 */
export function extractIE(text, { extract = true, hyperlink = true, citation = true, latex = true } = {}) {
    if (!extract) return { text, ie: [], inline_entities: [] }

    const buatIE = (tipe, ie) => {
        if (tipe === 'hyperlink') {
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
        if (tipe === 'citation') {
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
        if (tipe === 'latex') {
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

    const ie = []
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
            const tipe = open === '(' ? 'link' : 'latex'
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

            if (tipe === 'latex') {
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

            const entity = buatIE(data.type, data.ie)
            if (entity) inline_entities.push(entity)

            i = end - 1
        }
    }

    result += text.slice(last)
    return { text: result, ie, inline_entities }
}

// ─────────────────────────────────────────────────────────────────────────────
// Registry PRIMITIF — semua primitive GenAI dari referensi tesgenai.js
// (bentuk JSON tiap primitive disalin apa adanya dari referensi itu)
// ─────────────────────────────────────────────────────────────────────────────

const nowSec = () => Math.floor(Date.now() / 1000)
const sekarangMs = () => Date.now()

/**
 * Isi `media` dari URL/buffer: buffer di-upload dulu (jalur crypto), URL dilewatkan apa adanya.
 * `kumpulan` = array penampung mediaDetailsMetadataList — upload crypto WAJIB didaftarkan
 * di situ, kalau tidak klien nggak bisa mendekripsi gambarnya (`jarvis-media://` tanpa
 * entri crypto = kotak hitam, bukti TES P).
 */
async function isiMedia(client, sumber, mimetype = 'image/jpeg', kumpulan = null) {
    if (sumber == null || sumber === '') return null
    if (typeof sumber === 'string' && /^https?:\/\//i.test(sumber)) return { url: sumber, mime_type: mimetype }
    if (typeof sumber === 'string' && /^jarvis-media:\/\//i.test(sumber)) return { url: sumber, mime_type: mimetype }
    const buf = await ambilBuffer(sumber)
    if (!buf?.length) return null
    const up = await uploadRich(client, buf, {
        jenis: mimetype.startsWith('video') ? 'video' : 'image',
        mimetype,
        sandboxPath: `sandbox://workspace/your_files/jarvis/prim-${randomBytes(4).toString('hex')}${mimetype.startsWith('video') ? '.mp4' : '.jpg'}`
    })
    kumpulan?.push({
        id: up.id,
        mediaDetailsMetadata: up.media,
        highResMedia: up.media,
        previewMedia: up.media
    })
    return { url: up.url, mime_type: mimetype }
}

/** Tandai MediaItem crypto supaya klien LANGSUNG mengunduh gambarnya (auto-download). */
function terapkanAutodl(node) {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) { for (const n of node) terapkanAutodl(n); return node }
    const url = typeof node.url === 'string' ? node.url : ''
    const mediaCrypto = url.startsWith('jarvis-media://')
    const itemMedia = node.__typename === 'GenAIMediaItem'
        || (mediaCrypto && (node.mime_type || node.width || node.height))
    if (mediaCrypto && itemMedia) {
        if (node.asset_query_status === undefined) node.asset_query_status = 'FETCHED'
        if (node.__typename === undefined) node.__typename = 'GenAIMediaItem'
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') terapkanAutodl(v)
    return node
}

const teksSub = (t) => (t == null || t === '' ? null : { messageType: 2, messageText: String(t) })

/**
 * Isi submessage per primitive (messageType + metadata) — bentuknya dari
 * referensi tesgenai.js. `addText`/`addTip`/`addMetadata` nggak lewat sini
 * karena submessages-nya sudah ditulis langsung di method-nya.
 */
function subPrimitif(nama, data, prim) {
    switch (nama) {
        case 'divider': return teksSub(data.text ?? 'Divider')
        case 'spacer': return teksSub(data.text ?? 'Spacer')
        case 'metadata': return teksSub(data.text ?? 'Metadata text')
        case 'foatext': return teksSub(data.text ?? 'FOA Text')
        case 'think': return teksSub(data.text ?? 'Thinking')
        case 'progress': return teksSub(data.text ?? 'Progress')
        case 'task': return teksSub(data.title ?? 'Task')
        case 'timestamp': return teksSub(data.text ?? 'Timestamp placeholder')
        // reel = messageType 9 (contentItemsMetadata) — sama dengan addReels
        case 'reel': {
            const items = listaDari(data.items ?? data.reel ?? data)
            return {
                messageType: 9,
                contentItemsMetadata: {
                    contentType: 1,
                    itemsMetadata: items.map((item) => ({
                        reelItem: {
                            title: String(item.creator ?? item.username ?? item.title ?? ''),
                            profileIconUrl: item.avatar_url ?? item.profileIconUrl,
                            thumbnailUrl: item.thumbnail_url ?? item.thumbnailUrl,
                            videoUrl: item.reels_url ?? item.videoUrl ?? item.url
                        }
                    }))
                }
            }
        }
        case 'post': return teksSub(data.text ?? 'Post')
        // Gambar TUNGGAL = INLINE_IMAGE (3), kumpulan gambar = GRID_IMAGE (1).
        // Proto: `AIRichResponseInlineImageMetadata { imageUrl, imageText, alignment, tapLinkUrl }`
        //        `AIRichResponseGridImageMetadata { gridImageUrl, imageUrls }`
        case 'imageprim': {
            const media = prim?.full_image ?? prim?.media
            if (!media?.url) return teksSub(data.text ?? 'Image primitive')
            return {
                messageType: 3,
                imageMetadata: {
                    imageUrl: { imagePreviewUrl: media.url, imageHighResUrl: media.url, sourceUrl: media.url },
                    imageText: String(data.text ?? ''),
                    // 0 = LEADING, 1 = TRAILING, 2 = CENTER
                    alignment: Number(data.alignment ?? 2)
                }
            }
        }
        case 'grid': {
            const ambilMedia = (p) => p?.full_image ?? p?.preview_image ?? p?.media
            const urls = prim?.__typename === 'GenAIGridLayoutViewModel'
                ? prim.primitives.map(ambilMedia).filter((u) => u?.url)
                : [ambilMedia(prim)].filter((u) => u?.url)
            if (!urls.length) return teksSub(data.text ?? 'Grid')
            return {
                messageType: 1,
                gridImageMetadata: {
                    gridImageUrl: { imagePreviewUrl: urls[0]?.url },
                    imageUrls: urls.map((u) => ({ imagePreviewUrl: u.url, imageHighResUrl: u.url, sourceUrl: u.url }))
                }
            }
        }
        case 'video': return teksSub(data.text ?? 'Video primitive')
        case 'pills':
        case 'chainingsuggest':
        case 'multi': return teksSub(data.text ?? (nama === 'multi' ? 'Multi' : 'Follow-up'))
        case 'quiz': return teksSub(data.text ?? data.title ?? 'Quiz')
        case 'actions': return teksSub(data.text ?? 'Actions')
        case 'footeraction': return teksSub(data.text ?? 'Footer actions')
        // LATEX = 8 → `AIRichResponseLatexMetadata { text, expressions[{latexExpression, url, width, height, fontHeight, ...} }]`
        case 'latex': {
            const rumus = String(data.latex ?? data.latex_expression ?? data.text ?? '')
            if (!rumus) return null
            return {
                messageType: 8,
                latexMetadata: {
                    text: rumus,
                    expressions: [{
                        latexExpression: rumus,
                        width: Number(data.width ?? 220),
                        height: Number(data.height ?? 60),
                        fontHeight: Number(data.fontHeight ?? 22),
                        imageTopPadding: 4,
                        imageLeadingPadding: 4,
                        imageBottomPadding: 4,
                        imageTrailingPadding: 4
                    }]
                }
            }
        }
        case 'chain': return teksSub(data.text ?? 'Chain of thought')
        case 'search': return teksSub(data.text ?? 'Search')
        case 'searchad': return teksSub(data.text ?? 'Search ad')
        case 'planner': return teksSub(data.text ?? 'Planner')
        case 'map': return subMap(data)
        case 'locationperm': return teksSub(data.title ?? 'Location permission')
        case 'product': return teksSub(data.title ?? 'Product')
        case 'compactentity': return teksSub(data.title ?? 'Compact entity')
        case 'comment': return teksSub(data.comment_text ?? 'Comment')
        case 'sports': return teksSub(data.status_detail ?? data.league ?? 'Sports widget')
        case 'reminder': return teksSub(data.title ?? 'Reminder')
        case 'file': return teksSub(data.text ?? 'File')
        case 'quota': return teksSub(data.title ?? 'Quota upsell')
        case 'consent': return teksSub(data.title ?? 'Consent')
        case 'transparency': return teksSub(data.text ?? 'P13N transparency')
        case 'accountlink': return teksSub(data.title ?? 'Account linking')
        case 'fused': return teksSub(data.title ?? 'Fused comparison')
        case 'clippy': return teksSub(data.text ?? data.title ?? 'Clippy')
        case 'widget3p': return teksSub(data.text ?? data.header?.title ?? '3P widget')
        case 'hscroll':
        case 'vstack': return teksSub(data.text ?? (nama === 'hscroll' ? 'HScroll' : 'VStack'))
        default: return null
    }
}

const daftar = (v) => (Array.isArray(v) ? v : [v])
const listaDari = (v) => (Array.isArray(v) ? v : [v]).filter(Boolean)

/**
 * Urutan resolusi field media: hasil `prepare()` dulu (sudah lewat upload crypto
 * kalau sumbernya buffer), baru nilai mentah (URL http(s) dipakai apa adanya).
 * Dipakai supaya bentuk section hasil porting identik dengan AIRich.
 */
const mResolve = (siap, mentah) => (siap === undefined ? mentah : siap)
// `amanMedia` balikin STRING url (sudah di-upload), nilai mentahnya juga string URL
// dari pemanggil → jangan asal `?.url` (itu bikin undefined dan thumbnail hilang).
const urlMedia = (siap, mentah) => {
    const m = mResolve(siap, mentah)
    return typeof m === 'string' ? m : m?.url
}
const medResolve = (siap, mentah) => {
    const m = mResolve(siap, mentah)
    if (typeof m === 'string') return { url: m }
    return m?.url ? m : undefined
}

/** Satu entri `sources[]` AIRich.addSource — favicon selalu ada (url boleh undefined). */
function bangunSumber(source) {
    const o = Array.isArray(source)
        ? { icon: source[0], url: source[1], title: source[2], subtitle: source[3] }
        : source
    return {
        source_type: 'THIRD_PARTY',
        source_display_name: o.title ?? '',
        source_subtitle: o.subtitle ?? '',
        source_url: o.url ?? '',
        favicon: {
            url: mResolve(o._favicon, o.favicon ?? o.icon),
            mime_type: 'image/jpeg',
            width: 16,
            height: 16
        }
    }
}

/** Satu entri `GenAIReelPrimitive` AIRich.addReels. */
function bangunReel(item) {
    return {
        reels_url: item.videoUrl ?? item.url ?? '',
        thumbnail_url: urlMedia(item._thumbnail, item.thumbnailUrl ?? item.thumbnail),
        creator: item.username ?? item.title ?? '',
        avatar_url: urlMedia(item._avatar, item.profileIconUrl ?? item.profile_url ?? item.profile),
        reels_title: item.reels_title ?? item.title ?? '',
        likes_count: item.likes_count ?? item.like ?? 0,
        shares_count: item.shares_count ?? item.share ?? 0,
        view_count: item.view_count ?? item.view ?? 0,
        reel_source: item.reel_source ?? item.source ?? 'IG',
        is_verified: !!(item.is_verified || item.verified),
        __typename: 'GenAIReelPrimitive'
    }
}

/** Satu submessage map dari koordinat (messageType 7) — sama dengan referensi. */
/**
 * Submessage map (`AIRichResponseSubMessageType.MAP = 7`).
 * Bentuk field dari proto `WAProto.proto` → `AIRichResponseMapMetadata`:
 *   centerLatitude, centerLongitude, latitudeDelta, longitudeDelta,
 *   annotations[{ annotationNumber, latitude, longitude, title, body }], showInfoList
 * CATATAN: nama field annotation itu `body`, BUKAN `subtitle` (versi lama salah →
 * peta render kosong).
 */
function subMap(data = {}) {
    const lat = data.static_map?.latitude
    const lon = data.static_map?.longitude
    if (lat == null || lon == null) return teksSub(data.text ?? 'Map')
    return {
        messageType: 7,
        mapMetadata: {
            centerLatitude: Number(lat),
            centerLongitude: Number(lon),
            latitudeDelta: Number(data.static_map?.latitude_delta ?? 0.05),
            longitudeDelta: Number(data.static_map?.longitude_delta ?? 0.05),
            showInfoList: data.showInfoList !== false,
            annotations: (data.items ?? []).map((it, i) => ({
                annotationNumber: i + 1,
                latitude: Number(it.latitude ?? lat),
                longitude: Number(it.longitude ?? lon),
                title: String(it.name ?? it.title ?? ''),
                body: String(it.address ?? it.body ?? '')
            }))
        }
    }
}

/** Resolve URL media buat field yang BOLEH kosong: error/gagal → undefined. */
async function amanMedia(client, sumber, mimetype, kumpulan = null) {
    try {
        return (await isiMedia(client, sumber, mimetype, kumpulan))?.url
    } catch (err) {
        console.log(`[richforward] media primitive dilewati: ${err?.message || err}`)
        return undefined
    }
}

/**
 * Registry primitive forwarded.
 *
 * Tiap entri = fungsi async `(data, ctx)` → descriptor
 * `{ primitive }` (satu primitive), `{ primitives, layout }` (layout multi:
 * HScroll/VStack/Grid) atau `{ sections }` (beberapa section sekaligus).
 * `ctx.client` dipakai buat upload buffer (jalur crypto `jarvis-media://`).
 *
 * Bentuk JSON tiap primitive SAMA dengan referensi `tesgenai.js`; field yang
 * dinamis (bot name, waktu) diambil dari `data` supaya bisa diuji deterministik.
 */

// ── helper khusus builder schema (referensi `cro-mb-lib` 1.0.0) ───────────
// `static_url` dipakai bareng: `GenAIMapItemStaticMap` butuh DUA url.

const gambarUrl = (v, fallback) => (v === undefined
    ? undefined
    : { url: typeof v === 'string' ? v : v?.url, url_fallback: typeof v === 'string' ? (fallback ?? v) : (v?.url_fallback ?? v?.url) })

const itemTempat = (t = {}) => ({
    ...(t.id === undefined ? {} : { id: String(t.id) }),
    name: t.name ?? t.title ?? '',
    description: t.description,
    image_url: t.image_url ?? t.image,
    item_type: t.item_type ?? 'PLACE',
    ...(t.category_name || t.category_id
        ? { category: { category_id: t.category_id, display_name: t.category_name, __typename: 'GenAIPlaceDetailsItemCategory' } }
        : {}),
    price_level: t.price_level,
    opening_status: t.opening_status,
    ...(t.rating === undefined ? {} : { rating: { avg_rating: Number(t.rating), __typename: 'GenAIPlaceDetailsItemRating' } }),
    address: {
        latitude: Number(t.latitude ?? t.lat ?? 0),
        longitude: Number(t.longitude ?? t.lng ?? 0),
        street_address: t.street_address,
        street: t.street,
        locality: t.locality,
        region: t.region,
        country: t.country,
        postal_code: t.postal_code,
        timezone: t.timezone
    },
    __typename: 'GenAIPlaceDetailsItem'
})

const timSports = (t) => (t === undefined
    ? undefined
    : {
        name: t.name,
        abbreviation: t.abbreviation,
        country_code: t.country_code ?? t.countryCode,
        ...(t.icon === undefined ? {} : { icon: { image: gambarUrl(t.icon, t.icon_fallback), __typename: 'GenAISportsTeamIcon' } }),
        __typename: 'GenAISportsTeam'
    })

const rekorSports = (r) => (r === undefined
    ? undefined
    : { wins: r.wins, losses: r.losses, ties: r.ties, __typename: 'GenAISportsTeamRecord' })

export const PRIMITIF = {
    // ── chrome ────────────────────────────────────────────────────────────
    // DUA sumber sepakat beda field: whatsmeow (`primitive.go`) pakai `type`,
    // referensi klien (`cro-mb-lib/metaai.js`) pakai `divider_type`. Kirim
    // dua-duanya — field asing diabaikan klien, yang penting salah satu cocok.
    divider: (data = {}) => {
        const jenis = data.type ?? data.divider_type ?? 'HORIZONTAL_LINE'
        return { primitive: { type: jenis, divider_type: jenis, __typename: 'GenAIDividerPrimitive' } }
    },
    // SCHEMA (whatsmeow `types/richresponse/primitive.go`): field-nya `spacing`.
    spacer: (data = {}) => ({
        primitive: { spacing: Number(data.spacing ?? data.height ?? 32), __typename: 'GenAISpacerPrimitive' }
    }),
    // `GenAIMetadataTextPrimitive` ditolak klien → pakai markdown (lihat addTip).
    metadata: (data = {}) => ({
        primitive: { text: data.text ?? '', __typename: 'GenAIMarkdownTextUXPrimitive' }
    }),
    foatext: (data = {}) => ({
        primitive: { text: data.text ?? '', __typename: 'FOATextPrimitive' }
    }),

    // ── status ────────────────────────────────────────────────────────────
    // SCHEMA: `GenAIBotThinkingStatusPrimitive { title, is_in_progress }`.
    // `is_in_progress: true` = satu-satunya bentuk yang digambar klien (bukti
    // device di `progress`, yang primitifnya identik dengan ini).
    // SCHEMA (`cro-mb-lib/metaai.js` → `statusSection`): `{ title, icon,
    // is_in_progress, meta_search_apps, thought_duration_sec }`. `icon` enum:
    // THINKING | WEB_SEARCH | META_SEARCH. Dulu kita cuma kirim title +
    // is_in_progress; ikon memang opsional, tapi ikut dikirim biar lengkap.
    think: (data = {}) => ({
        primitive: {
            title: String(data.title ?? data.text ?? 'Sedang berpikir…'),
            icon: data.icon ?? 'THINKING',
            is_in_progress: data.is_in_progress !== false,
            ...(data.meta_search_apps ? { meta_search_apps: data.meta_search_apps } : {}),
            ...(data.thought_duration_sec === undefined ? {} : { thought_duration_sec: Number(data.thought_duration_sec) }),
            __typename: 'GenAIBotThinkingStatusPrimitive'
        }
    }),
    // `GenAIBotProgressStatusPrimitive` = `GenAIBotThinkingStatusPrimitive`
    // (alias di primitive.go) → field sama persis.
    progress: (data = {}) => ({
        primitive: {
            title: String(data.title ?? data.text ?? ''),
            icon: data.icon ?? 'THINKING',
            is_in_progress: data.is_in_progress !== false,
            ...(data.meta_search_apps ? { meta_search_apps: data.meta_search_apps } : {}),
            ...(data.thought_duration_sec === undefined ? {} : { thought_duration_sec: Number(data.thought_duration_sec) }),
            __typename: 'GenAIBotProgressStatusPrimitive'
        }
    }),
    // SCHEMA: `GenAITaskPrimitive { task_id, title, subtitle, status }`.
    // Field `progress` TIDAK ada di schema (dulu dikirim → diabaikan).
    task: (data = {}) => ({
        primitive: {
            task_id: String(data.task_id ?? `task_${sekarangMs()}`),
            title: String(data.title ?? ''),
            subtitle: String(data.subtitle ?? ''),
            status: String(data.status ?? 'RUNNING'),
            __typename: 'GenAITaskPrimitive'
        }
    }),
    timestamp: (data = {}) => ({
        primitive: { placeholder: data.placeholder ?? true, __typename: 'GenAITimestampPlaceholderPrimitive' }
    }),

    // ── media ─────────────────────────────────────────────────────────────
    // Varian sections dari addVideo/addImage: media-nya URL PUBLIK yang dipakai
    // apa adanya (bukan buffer → upload crypto).
    reel: (data = {}) => ({
        layout: 'HScroll',
        primitives: listaDari(data.items ?? data.reel ?? data).map(bangunReel)
    }),
    // Elaina/post_id/reels_url/video_delivery_response
    video: async (data = {}, ctx = {}) => ({
        primitive: {
            post_id: data.post_id ?? `vid_${sekarangMs()}`,
            reels_url: data.reels_url ?? data.url ?? '',
            reels_title: data.reels_title ?? data.title ?? '',
            creator: data.creator ?? '',
            video_delivery_response: {
                status: data.status ?? 'READY',
                ...(data.url || data.media
                    ? { media: data.media ?? await isiMedia(ctx.client, data.url, data.mime_type ?? 'video/mp4', ctx.media) }
                    : {}),
                ...(data.thumbnail_url || data.thumbnail
                    ? { thumbnail_url: data.thumbnail_url ?? await isiMedia(ctx.client, data.thumbnail, 'image/jpeg', ctx.media).then((m) => m?.url) }
                    : {})
            },
            __typename: 'GenAIVideoPrimitive'
        }
    }),
    // SCHEMA: `GenAIImagePrimitive { full_image, preview_image }` — MediaItem
    // `{ url, url_fallback, width, height, mime_type }`. Field `media` bikin KOSONG.
    imageprim: async (data = {}, ctx = {}) => {
        // `paksa_upload: true` = URL http(s) pun diunduh dulu lalu di-upload jadi
        // `jarvis-media://` (URL publik apa adanya = gambar hilang di kartu rich).
        const sumberIsi = data.url ?? data.image
        const isi = data.full_image
            ?? data.media
            ?? await isiMedia(
                ctx.client,
                data.paksa_upload && typeof sumberIsi === 'string' && /^https?:\/\//i.test(sumberIsi)
                    ? await ambilBuffer(sumberIsi)
                    : sumberIsi,
                data.mime_type ?? 'image/jpeg',
                ctx.media
            )
        // Thumbnail di chat = `preview_image`; kalau sumbernya beda, upload juga.
        const sumberPratinjau = data.preview_url
        const pratinjau = sumberPratinjau
            ? await isiMedia(
                ctx.client,
                data.paksa_upload && typeof sumberPratinjau === 'string' && /^https?:\/\//i.test(sumberPratinjau)
                    ? await ambilBuffer(sumberPratinjau)
                    : sumberPratinjau,
                data.mime_type ?? 'image/jpeg',
                ctx.media
            )
            : null
        const media = typeof isi === 'string' ? { url: isi, mime_type: data.mime_type ?? 'image/jpeg' } : isi
        if (!media?.url) return { primitive: { __typename: 'GenAIImagePrimitive', full_image: null, preview_image: null } }
        const item = {
            url: media.url,
            mime_type: media.mime_type ?? data.mime_type ?? 'image/jpeg',
            ...(Number(media.width ?? data.width) > 0 ? { width: Number(media.width ?? data.width) } : {}),
            ...(Number(media.height ?? data.height) > 0 ? { height: Number(media.height ?? data.height) } : {})
        }
        return {
            primitive: {
                full_image: item,
                preview_image: data.preview_image ?? (pratinjau?.url ? pratinjau : item),
                __typename: 'GenAIImagePrimitive'
            }
        }
    },
    post: (data = {}) => {
        const items = listaDari(data.items ?? data.post ?? data)
        return {
            layout: 'HScroll',
            primitives: items.map((p) => ({
                title: p.title ?? '',
                subtitle: p.subtitle ?? '',
                username: p.username ?? '',
                profile_picture_url: urlMedia(p._profile_picture, p.profile_picture_url ?? p.profile_url ?? p.profile),
                is_verified: !!(p.is_verified || p.verified),
                thumbnail_url: urlMedia(p._thumbnail, p.thumbnail_url ?? p.thumbnail),
                post_caption: p.post_caption ?? '',
                likes_count: p.likes_count ?? 0,
                comments_count: p.comments_count ?? 0,
                shares_count: p.shares_count ?? 0,
                post_url: p.url ?? p.post_url ?? '',
                post_deeplink: p.post_deeplink ?? '',
                source_app: p.source_app ?? '',
                footer_label: p.footer_label ?? '',
                footer_icon: urlMedia(p._footer_icon, p.footer_icon),
                is_carousel: !!p.is_carousel,
                orientation: p.orientation ?? 'LANDSCAPE',
                post_type: p.post_type ?? 'VIDEO',
                __typename: 'GenAIPostPrimitive'
            }))
        }
    },

    // ── interactive ───────────────────────────────────────────────────────
    // pills = varian baru (suggestions), chainingsuggest = prompt_text (AIRich.addSuggest)
    // Pill = LAYOUT berisi primitive pill, BUKAN satu container `{suggestions}`.
    // Bukti device: bentuk container cuma menggambar kotak kosong. Bentuk di bawah
    // disalin dari `AIRich.addSuggest()` yang memang render.
    pills: (data = {}) => {
        const items = daftar(data.suggestions ?? data.pills ?? data).map((s) => ({
            prompt_text: String(typeof s === 'string' ? s : (s?.text ?? s?.prompt ?? '')),
            prompt_type: 'SUGGESTED_PROMPT',
            __typename: 'GenAIFollowUpSuggestionPillPrimitive'
        }))
        if (items.length === 1) return { primitive: items[0] }
        return { layout: data.scroll === false ? 'ActionRow' : 'HScroll', primitives: items }
    },
    chainingsuggest: (data = {}) => ({
        primitive: {
            suggestions: daftar(data.suggestions ?? []).map((s) => ({ text: s.text ?? '', prompt: s.prompt ?? '' })),
            __typename: 'GenAIChainingSuggestionPrimitive'
        }
    }),
    quiz: (data = {}) => ({
        primitive: {
            title: data.title ?? 'Quiz',
            questions: daftar(data.questions ?? []).map((q) => ({
                question_text: q.question_text ?? '',
                options: q.options ?? [],
                correct_index: q.correct_index ?? 0,
                __typename: 'GenAIQuizQuestion'
            })),
            __typename: 'GenAIQuizPrimitive'
        }
    }),
    actions: (data = {}) => {
        const primitives = [{
            rows: daftar(data.rows ?? []).map((r) => ({
                title: r.title ?? '',
                subtitle: r.subtitle ?? '',
                row_type: r.row_type ?? 'ACTION',
                __typename: 'GenAIActionListRow'
            })),
            __typename: 'GenAIActionListPrimitive'
        }]
        if (data.buttons?.length) {
            primitives.push({
                buttons: daftar(data.buttons).map((b) => ({
                    label: b.label ?? '',
                    action_id: b.action_id ?? '',
                    __typename: 'GenAIActionButton'
                })),
                __typename: 'GenAIActionGroupPrimitive'
            })
        }
        return { sections: primitives.map(singleRich) }
    },
    // SCHEMA (payload FOA asli + `cro-mb-lib` → `footerActionSection`):
    // `{ cta_text, cta_type, cta_url }`. Bentuk lama `{ actions: [...] }` bukan
    // field schema mana pun → nggak pernah dirender. `cta_type` di payload asli
    // pakai `OPEN_URL` (bukan cuma enum cro-mb-lib), jadi dibiarkan passthrough.
    footeraction: (data = {}) => ({
        primitive: {
            cta_text: String(data.cta_text ?? data.label ?? data.text ?? ''),
            cta_type: data.cta_type ?? data.type ?? 'OPEN_URL',
            ...((data.cta_url ?? data.url) ? { cta_url: data.cta_url ?? data.url } : {}),
            __typename: 'GenAIFooterActionPrimitive'
        }
    }),

    // ── knowledge / research ──────────────────────────────────────────────
    // SCHEMA: field-nya `latex_expression` (+ varian `item.latex_expression`), bukan `latex`.
    latex: (data = {}) => {
        const rumus = String(data.latex_expression ?? data.latex ?? data.expression ?? data.text ?? '')
        return {
            primitive: {
                latex_expression: rumus,
                ...(data.item ? { item: { latex_expression: String(data.item?.latex_expression ?? rumus) } } : {}),
                __typename: 'GenAILatexUXPrimitive'
            }
        }
    },
    chain: (data = {}) => ({
        primitive: {
            steps: daftar(data.steps ?? []).map((s) => ({
                title: s.title ?? '',
                body: s.body ?? '',
                status: s.status ?? 'PLANNED',
                __typename: 'GenAIChainOfThoughtStepMarkdownText'
            })),
            __typename: 'GenAIChainOfThoughtStepPrimitive'
        }
    }),
    // Bentuk `{results: [...]}` cuma menggambar kartu KOSONG di device. Yang
    // TERBUKTI render = bentuk `AIRich.addSource()`: `{sources: [...]}` dengan
    // `source_type`/`source_display_name`/`source_url`/`favicon` (TES X3 "Sources").
    // `results` mentah tetap didukung buat pemanggil lama, tapi dinormalkan.
    search: (data = {}) => {
        const daftarS = data.sources ?? data.results ?? []
        const sources = daftar(daftarS).map((r) => {
            if (r?.source_display_name || r?.favicon) return r
            return {
                source_type: 'THIRD_PARTY',
                source_display_name: r?.title ?? r?.source_display_name ?? '',
                source_subtitle: r?.snippet ?? r?.subtitle ?? '',
                source_url: r?.url ?? '',
                favicon: r?.favicon?.url || r?.icon
                    ? { url: r?.favicon?.url ?? r?.icon, mime_type: 'image/jpeg', width: 16, height: 16 }
                    : undefined
            }
        })
        return { sections: [singleRich({ sources, __typename: 'GenAISearchResultPrimitive' })] }
    },
    searchad: (data = {}) => ({
        primitive: {
            title: data.title ?? '',
            body: data.body ?? '',
            url: data.url ?? '',
            image_url: data.image_url ?? data.image,
            __typename: 'GenAISearchAdPrimitive'
        }
    }),
    planner: (data = {}) => {
        const sections = []
        if (data.steps) {
            sections.push(singleRich({
                steps: daftar(data.steps).map((s) => ({
                    title: s.title ?? '',
                    status: s.status ?? 'PLANNED',
                    snippet: s.snippet ?? '',
                    __typename: 'GenAISearchPlannerStep'
                })),
                __typename: 'GenAISearchPlannerStepsPrimitive'
            }))
        }
        if (data.text != null || data.snippet) {
            sections.push(singleRich({
                text: data.text ?? data.snippet,
                status: data.status ?? 'COMPLETED',
                __typename: 'GenAISearchPlannerStepSnippetPrimitive'
            }))
        }
        return { sections }
    },

    // ── maps / places ─────────────────────────────────────────────────────
    // SCHEMA (`cro-mb-lib/metaai.js` → `mapSection`):
    // `{ map_query_status: FETCHING|FETCHED|FAILED, static_map: GenAIMapItemStaticMap
    //    { default_url, dark_theme_url }, items: GenAIPlaceDetailsItem[], motivation }`.
    // Bentuk lama salah di DUA tempat: `map_query_status: 'SUCCESS'` (tidak ada di
    // enum → klien batal gambar) dan `static_map: {}` kosong padahal butuh default_url.
    map: (data = {}) => {
        const statusMap = String(data.map_query_status ?? 'FETCHED').toUpperCase()
        const peta = data.static_map ?? data.static_map_url
        const urlPeta = typeof peta === 'string' ? peta : peta?.default_url ?? peta?.url
        const urlPetaGelap = typeof peta === 'string' ? peta : peta?.dark_theme_url ?? urlPeta
        return {
            primitive: {
                map_query_status: statusMap === 'SUCCESS' ? 'FETCHED' : statusMap,
                ...(urlPeta
                    ? { static_map: { default_url: urlPeta, dark_theme_url: urlPetaGelap ?? urlPeta, __typename: 'GenAIMapItemStaticMap' } }
                    : {}),
                items: daftar(data.items ?? []).filter((i) => i && typeof i === 'object').map(itemTempat),
                motivation: data.motivation ?? 'SHOW_MAP',
                __typename: 'GenAIMapPrimitive'
            }
        }
    },
    // SCHEMA: `{ placeholder }` saja (bukan title/body).
    locationperm: (data = {}) => ({
        primitive: {
            placeholder: String(data.placeholder ?? data.title ?? ''),
            __typename: 'GenAILocationPermissionPrimitive'
        }
    }),

    // ── commerce / entity ─────────────────────────────────────────────────
    // Bentuk = referensi (image URL apa adanya); jalur crypto addProduct tetap sendiri
    product: (data = {}) => ({
        primitive: {
            title: data.title,
            brand: data.brand,
            price: data.price,
            sale_price: data.sale_price,
            product_url: data.product_url ?? data.url,
            image: data.image?.url ? data.image : (data.image ? { url: data.image } : undefined),
            additional_images: data.additional_images ?? (data.image?.url ? [{ url: data.image.url }] : (data.image ? [{ url: data.image }] : [])),
            __typename: 'GenAIProductItemCardPrimitive'
        }
    }),
    compactentity: (data = {}) => ({
        primitive: {
            title: data.title ?? '',
            subtitle: data.subtitle ?? '',
            entity_id: data.entity_id ?? `ent_${sekarangMs()}`,
            entity_type: data.entity_type ?? 'PERSON',
            action_type: data.action_type ?? 'MESSAGE',
            image_url: data.image_url ?? data.image,
            __typename: 'GenAICompactEntityPrimitive'
        }
    }),
    comment: (data = {}) => ({
        primitive: {
            comment_text: data.comment_text ?? '',
            comment_url: data.comment_url ?? '',
            actor_name: data.actor_name ?? '',
            likes_count: data.likes_count ?? 0,
            replies_count: data.replies_count ?? 0,
            __typename: 'GenAICommentPrimitive'
        }
    }),
    // SCHEMA (`cro-mb-lib/metaai.js` → `sportsSection`): tim & skor ada di
    // `content` yang di-type `GenAIAmericanFootballGameContent`, BUKAN di root.
    // Itu sebabnya versi lama (`content: {}` / home+away di root) selalu kosong.
    sports: (data = {}) => ({
        primitive: {
            game_id: String(data.game_id ?? `game_${sekarangMs()}`),
            league: data.league ?? 'NFL',
            status: data.status ?? 'LIVE',
            status_detail: data.status_detail ?? '',
            start_time_utc_seconds: Number(data.start_time_utc_seconds ?? data.start_time ?? nowSec()),
            ...(data.venue === undefined
                ? {}
                : { venue: { name: data.venue?.name, city: data.venue?.city, state: data.venue?.state, country: data.venue?.country, __typename: 'GenAISportsVenue' } }),
            ...(data.group === undefined && data.group_name === undefined
                ? {}
                : { group: { group_name: data.group_name ?? data.group, __typename: 'GenAISportsGroup' } }),
            content: {
                home_team: timSports(data.home_team ?? (data.home ? { name: data.home } : undefined)),
                away_team: timSports(data.away_team ?? (data.away ? { name: data.away } : undefined)),
                home_score: data.home_score,
                away_score: data.away_score,
                home_record: rekorSports(data.home_record),
                away_record: rekorSports(data.away_record),
                season_type: data.season_type,
                week: data.week,
                __typename: data.content_typename ?? 'GenAIAmericanFootballGameContent'
            },
            __typename: 'GenAISportsWidgetPrimitive'
        }
    }),

    // ── system / consent / upsell ─────────────────────────────────────────
    reminder: (data = {}) => ({
        primitive: {
            reminder_id: data.reminder_id ?? `rem_${sekarangMs()}`,
            title: data.title ?? '',
            trigger_type: data.trigger_type ?? 'ABSOLUTE_TIME',
            trigger_time: data.trigger_time ?? nowSec(),
            thumbnail_url: data.thumbnail_url ?? data.thumbnail,
            __typename: 'GenAIReminderPrimitive'
        }
    }),
    // Dipakai jalur `GenAIFilePrimitive` (bukan kartu dokumen `addDokumen`).
    // SCHEMA (`cro-mb-lib` → `fileSection`): `{ title, url, file_extension,
    // file_length, page_count, preview_image }`. `file_name`/`size_bytes` TIDAK
    // ada di schema — dulu cuma itu yang dikirim → kartu kosong.
    file: (data = {}) => {
        const sections = []
        if (data.file_name || data.url || data.media) {
            const ext = data.file_extension
                ?? (String(data.file_name ?? '').includes('.') ? String(data.file_name).split('.').pop() : undefined)
            sections.push(singleRich({
                url: data.media?.url ?? data.url ?? '',
                title: data.title ?? '',
                ...(ext ? { file_extension: String(ext).replace(/^\./, '') } : {}),
                file_length: Number(data.file_length ?? data.size_bytes ?? data.media?.size ?? 0),
                page_count: Number(data.page_count ?? 0),
                ...(data.preview_image ? { preview_image: data.preview_image } : {}),
                __typename: 'GenAIFilePrimitive'
            }))
        }
        if (data.link_url || data.file_link) {
            sections.push(singleRich({
                label: data.link_label ?? data.label ?? 'Download',
                url: data.link_url ?? data.file_link,
                __typename: 'GenAIFileLinkPrimitive'
            }))
        }
        return { sections }
    },
    // `quota` SUDAH terbukti render di device dengan `{ title, body, buttons }`,
    // jadi field itu TIDAK dibuang. Ditambah field versi referensi
    // (`body_line1`/`body_line2`/`meter_usage_type`/`benefit_type`) yang dibaca
    // klien untuk meteran kuota.
    quota: (data = {}) => ({
        primitive: {
            title: data.title ?? '',
            body: data.body ?? '',
            ...(data.body_line1 === undefined ? {} : { body_line1: data.body_line1 }),
            ...(data.body_line2 === undefined ? {} : { body_line2: data.body_line2 }),
            meter_usage_type: data.meter_usage_type ?? data.usage_type ?? 'META_AI_THINK_HARD',
            usage_type: data.usage_type ?? data.meter_usage_type ?? 'META_AI_THINK_HARD',
            ...(data.benefit_type === undefined ? {} : { benefit_type: data.benefit_type }),
            buttons: daftar(data.buttons ?? []).map((b) => ({
                label: b.label ?? '',
                __typename: 'GenAIMetaSubsQuotaUpsellButton'
            })),
            __typename: 'GenAIMetaSubsQuotaUpsellPrimitive'
        }
    }),
    consent: (data = {}) => ({
        primitive: {
            status: data.status ?? 'NEEDS_CONSENT',
            title: data.title ?? '',
            body: data.body ?? '',
            __typename: 'GenAIProfessionalConsentPrimitive'
        }
    }),
    transparency: (data = {}) => ({
        primitive: {
            signals: daftar(data.signals ?? []).map((s) => ({
                key: s.key ?? '',
                value: s.value ?? '',
                __typename: 'GenAIP13nUiSignalValue'
            })),
            __typename: 'GenAIP13NTransparencyPrimitive'
        }
    }),
    accountlink: (data = {}) => ({
        primitive: {
            integration: data.integration ?? '',
            status: data.status ?? 'INITIATED',
            title: data.title ?? '',
            __typename: 'GenAI3PAccountLinkingUpsellPrimitive'
        }
    }),

    // ── comparison / widgets ──────────────────────────────────────────────
    fused: (data = {}) => ({
        primitive: {
            title: data.title ?? '',
            columns: daftar(data.columns ?? []).map((c) => ({
                header: c.header ?? '',
                cells: c.cells ?? [],
                __typename: 'GenAIFusedComparisonColumn'
            })),
            cta: data.cta,
            __typename: 'GenAIFusedComparisonTablePrimitive'
        }
    }),
    clippy: (data = {}) => {
        const sections = [singleRich({
            artifact_type: data.artifact_type ?? 'STATIC_HTML',
            title: data.title ?? '',
            __typename: 'GenAIClippyWidgetPrimitive'
        })]
        if (data.text) sections.push(singleRich({ text: data.text, __typename: 'GenAIClippyFollowUpPrimitive' }))
        return { sections }
    },
    // SCHEMA (payload FOA asli): `header` = GenAI3PExtWidgetStandardHeader,
    // `body` = GenAI3PExtCalendarEventList { sections, ctas[] } — CTA-nya array
    // `ctas` dengan `toast`. Versi lama menaruh `body` sebagai string dan `cta`
    // tunggal → widget kosong.
    widget3p: (data = {}) => {
        const cta = (c) => ({
            label: String(c.label ?? ''),
            state: c.state ?? 'PENDING',
            kind: c.kind ?? 'OTHER',
            ...(c.tool_call_id ? { tool_call_id: String(c.tool_call_id) } : {}),
            ...(c.toast
                ? { toast: { label: String(c.toast?.label ?? c.toast), __typename: 'GenAI3PExtWidgetToast' } }
                : {}),
            __typename: 'GenAI3PExtWidgetCTA'
        })
        return {
            primitive: {
                header: {
                    title: String(data.header?.title ?? data.title ?? ''),
                    ...(data.header?.subtitle ? { subtitle: data.header.subtitle } : {}),
                    ...(data.header?.leading_items ? { leading_items: data.header.leading_items } : {}),
                    __typename: 'GenAI3PExtWidgetStandardHeader'
                },
                body: {
                    ...(data.body && typeof data.body === 'object' ? data.body : {}),
                    sections: daftar(data.body?.sections ?? data.sections ?? []),
                    ctas: daftar(data.body?.ctas ?? data.ctas ?? []).map(cta),
                    __typename: data.body?.__typename ?? 'GenAI3PExtCalendarEventList'
                },
                ...(data.cta ? { cta: data.cta } : {}),
                __typename: 'GenAI3PExtWidgetPrimitive'
            }
        }
    },

    // ── layouts ───────────────────────────────────────────────────────────
    hscroll: (data = {}) => ({
        layout: 'HScroll',
        primitives: daftar(data.primitives ?? data.items ?? []).map((p) => p?.primitive ?? p)
    }),
    vstack: (data = {}) => ({
        layout: 'VStack',
        primitives: daftar(data.primitives ?? data.items ?? []).map((p) => p?.primitive ?? p)
    }),
    grid: (data = {}) => ({
        layout: 'Grid',
        primitives: daftar(data.primitives ?? data.items ?? []).map((p) => p?.primitive ?? p)
    }),
    // combo beberapa primitive dalam SATU section-sekuens — bentuk = referensi `multi`
    multi: (data = {}) => {
        const suggestions = daftar(data.suggestions ?? data.pills ?? [])
        return {
            sections: [
                ...(data.text ? [singleRich({ text: data.text, __typename: 'GenAIMarkdownTextUXPrimitive' })] : []),
                ...(data.divider_type ? [singleRich({ divider_type: data.divider_type, __typename: 'GenAIDividerPrimitive' })] : []),
                ...(data.title || data.task ? [singleRich({
                    title: data.task?.title ?? data.title ?? '',
                    status: data.task?.status ?? data.status ?? 'DONE',
                    progress: data.task?.progress ?? data.progress ?? 1,
                    __typename: 'GenAITaskPrimitive'
                })] : []),
                ...(suggestions.length ? [singleRich({ suggestions, __typename: 'GenAIFollowUpSuggestionPillPrimitive' })] : []),
                ...daftar(data.primitives ?? []).map((p) => singleRich(p?.primitive ?? p))
            ],
            sub: teksSub(data.sub ?? 'Multi')
        }
    }
}

/** Jarak pendant `PRIMITIF` — dipakai test registry biar kelihatan mana yang kelewat. */
export const NAMA_PRIMITIF = Object.keys(PRIMITIF)

// ─────────────────────────────────────────────────────────────────────────────
// Builder
// ─────────────────────────────────────────────────────────────────────────────

const ROOT_TYPENAME = 'GenAIUnifiedResponse'

export class RichForward {
    /**
     * @param {object} client zapo client
     * @param {{botJid?: string, title?: string, disclaimer?: string,
     *          proof?: 'acak'|'tanpa'|'kosong'|'meta',
     *          messageSecret?: 'acak'|'meta',
     *          bungkus?: 'forwarded'|'plain'}} [opsi]
     * `proof` = isi `messageContextInfo.botMetadata.verificationMetadata`:
     * - `acak` (default): proof palsu ala MessageBuilder (versi lama lolos).
     * - `tanpa`: field-nya TIDAK dikirim sama sekali.
     * - `kosong`: dikirim `{ proofs: [] }`.
     * Dipakai buat ngetes apakah klien BARU menolak karena proof palsu
     * (lihat proto `BotSignatureVerificationMetadata` + `bot-signature.js`).
     */
    constructor(client, { botJid = BOT_JID, title = '', disclaimer = 'AI', proof = 'acak', messageSecret = 'acak', bungkus = 'forwarded' } = {}) {
        if (!client) throw new Error('zapo client diperlukan')
        this.client = client
        this.botJid = botJid
        this.title = title
        this.disclaimer = disclaimer
        if (!['acak', 'tanpa', 'kosong', 'meta'].includes(proof)) throw new Error(`proof harus 'acak' | 'tanpa' | 'kosong' | 'meta', bukan ${proof}`)
        if (!['acak', 'meta'].includes(messageSecret)) throw new Error(`messageSecret harus 'acak' | 'meta', bukan ${messageSecret}`)
        this.proof = proof
        this.messageSecret = messageSecret
        // `forwarded` = botForwardedMessage (jalur biasa, punya label "Forwarded").
        // `plain` = `richResponseMessage` TELANJANG di root message — bentuk yang
        // dipakai AIRich dan yang terbukti render di WA stable. Dipakai buat nguji
        // apakah primitive FOA cuma mau render di bentuk non-forwarded.
        if (!['forwarded', 'plain'].includes(bungkus)) throw new Error(`bungkus harus 'forwarded' | 'plain', bukan ${bungkus}`)
        this.bungkus = bungkus

        this._items = []   // urut sesuai pemanggilan
        this._produk = []  // kartu produk (dikirim di mode kartu)
        this._dokumen = [] // kartu dokumen (GenAIFilePrimitive, mode kartu)
        this._urutan = []  // urutan gabungan produk/dokumen/item sesuai pemanggilan
        this._sheets = []
        // Media primitive (imageprim/video/thumbnail/favicon) yang di-upload dari buffer:
        // dikumpulkan di sini supaya ikut masuk mediaDetailsMetadataList.
        this._uploads = []
        this._caption = ''
        this._stamp = Date.now()
        this._siap = false

        // chrome ala AIRich buat mode sections (kartu & envelope nggak pakai ini)
        this._subtitle = ''
        this._body = ''
        this._footer = ''
        this._screens = [] // embedded_screens tambahan dari addNative (addSheet tetap di envelope)
        this._contextInfo = null // tambahan dari setContextInfo (quote/mentionedJid/…)
    }

    // ── chrome (sama dengan AIRich: TypeError kalau bukan string) ────────────

    setTitle(title) {
        if (typeof title !== 'string') throw new TypeError('Title must be a string')
        this.title = title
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

    /** Context info tambahan (quote/mentionedJid/…) — digabung ke semua mode. */
    setContextInfo(ctx) {
        if (!ctx || typeof ctx !== 'object') throw new TypeError('ContextInfo must be an object')
        this._contextInfo = { ...(this._contextInfo ?? {}), ...ctx }
        return this
    }

    setFooter(footer) {
        if (typeof footer !== 'string') throw new TypeError('Footer must be a string')
        this._footer = footer
        return this
    }

    /**
     * Teks markdown (boleh multi-baris). `[teks](url)`, citation, dan latex
     * diekstrak jadi `inline_entities` — sama dengan `AIRich.addText`.
     */
    /** Dorong item ke `_items` + catat urutannya (buat payloadSections). */
    _pushItem(item) {
        this._items.push(item)
        this._urutan.push({ t: 'item', item })
        return this
    }

    addText(text, { hyperlink = true, citation = true, latex = true } = {}) {
        if (text == null || text === '') return this
        if (typeof text !== 'string') throw new TypeError('Text must be a string')
        this._pushItem({ jenis: 'teks', text, hyperlink, citation, latex })
        return this
    }

    /**
     * Tabel 2D (baris pertama = header).
     * `diTeks: true` → ditulis sebagai MARKDOWN TABLE di `display_text`, itu yang
     * benar-benar dirender klien. Default `false` tetap kirim `GenATableUXPrimitive`
     * di `sections` (klien mengabaikannya, cuma buat varian uji).
     * Perilaku lama dipertahankan: tabel saja (tanpa isi lain) tetap lewat mode
     * envelope. `diSections: true` memaksa tabel ikut mode sections bareng primitive lain.
     */
    addTable(tabel, { header = true, diTeks = false, diSections = false } = {}) {
        if (!Array.isArray(tabel) || !tabel.length) return this
        this._pushItem({ jenis: 'tabel', tabel, header, diTeks, diSections })
        return this
    }

    /** Foto (Buffer / path / URL). Ditampilkan besar; urutan ikut pemanggilan. */
    addImage(sumber, { alt = 'Thumb', mimetype = 'image/jpeg', sandboxPath = null } = {}) {
        this._pushItem({ jenis: 'gambar', sumber, alt, mimetype, sandboxPath })
        return this
    }

    /** Audio player. `gaya`: 'v1' (pemutar kecil) atau 'v2' (kartu podcast). */
    addAudio(sumber, { alt = 'Audio', mimetype = 'audio/mpeg', gaya = PEMAIN.v1, sandboxPath = null } = {}) {
        this._pushItem({ jenis: 'audio', sumber, alt, mimetype, gaya, sandboxPath })
        return this
    }

    /** Video (Buffer / path / URL) — node `media_type: 'video'` di envelope. */
    addVideo(sumber, { alt = 'Video', mimetype = 'video/mp4', sandboxPath = null } = {}) {
        this._pushItem({ jenis: 'video', sumber, alt, mimetype, sandboxPath })
        return this
    }

    /**
     * Kartu PRODUK asli (`GenAIProductItemCardPrimitive`) — gambar, judul, brand,
     * harga, dan tombol ke `product_url`.
     *
     * Kartu saja dikirim dalam "mode kartu": SATU stanza, `forwardOrigin: 4`,
     * TANPA edit pass — persis bentuk yang terbukti di device (TES Q3: kartu
     * tampil + thumb muncul). Thumb-nya tetap lewat crypto `jarvis-media://`.
     *
     * Kalau digabung dengan foto/audio/video, teks/tabel `diTeks`, atau sheet,
     * `payload()` otomatis pakai mode GABUNGAN (`payloadGabungan()`) — tetap
     * SATU pesan `forwardOrigin: 4` (kartu di `sections`, media di envelope).
     *
     * @param {object|object[]} data {title, brand, price, sale_price, url|product_url, image}
     */
    addProduct(data = {}) {
        const items = Array.isArray(data) ? data : [data]
        for (const item of items) {
            if (!item) continue
            this._produk.push(item)
            this._urutan.push({ t: 'produk', item })
        }
        return this
    }

    /**
     * Kartu DOKUMEN (`GenAIFilePrimitive`) — nama file, ukuran, dan tombol buka.
     * Ikut "mode kartu" (satu stanza, tanpa edit pass), atau mode GABUNGAN kalau
     * ada media/sheet/tabel `diTeks` (kartu dokumen jadi section paling bawah).
     *
     * Media SELALU ditunjuk `jarvis-media://<sha256(sandboxPath)>` + `mediaDetails.id`
     * = sha256(url). Bukti device TES Y: id literal (`jarvis-media://dok_1`) → kotak
     * hitam; sha256 → cover-nya render. (id literal sudah dibuang, bukan opsi lagi.)
     *
     * @param {object|object[]} data {file|buffer, title, subtitle, fileName, mimetype, cover}
     */
    addDokumen(data = {}) {
        const items = Array.isArray(data) ? data : [data]
        for (const item of items) {
            if (!item) continue
            this._dokumen.push(item)
            this._urutan.push({ t: 'dokumen', item })
        }
        return this
    }

    /** Sheet HTML native ("See details"). */
    addSheet(html, { title = 'Preview', tabHeader = 'Details', url = 'https://nixel.dev', trustedSources = ['nixel.dev'] } = {}) {
        if (!html) return this
        this._sheets.push({ html, title, tabHeader, url, trustedSources })
        return this
    }

    /** Teks utama di paling atas (opsional; sama dengan blok teks pertama). */
    setCaption(text) {
        this._caption = text == null ? '' : String(text)
        return this
    }

    // ── primitive sections (jalur forwarded, forwardOrigin 4, TANPA edit pass) ──

    /**
     * Tambah satu primitive GenAI berdasarkan nama di registry `PRIMITIF`.
     * Semua method di bawah cuma memanggil ini; kalau butuh primitive yang belum
     * punya method sendiri, panggil `addPrimitive('nama', data)`.
     */
    addPrimitive(nama, data = {}) {
        const pabrik = PRIMITIF[nama]
        if (!pabrik) throw new Error(`primitive "${nama}" nggak ada di registry PRIMITIF`)
        this._pushItem({ jenis: 'prim', nama, data })
        return this
    }

    /** Kode (codeblock) — sama dengan `AIRich.addCode`. */
    addCode(language, code) {
        if (typeof language !== 'string') throw new TypeError('Language must be a string')
        if (typeof code !== 'string') throw new TypeError('Code must be a string')
        this._pushItem({ jenis: 'kode', language, code })
        return this
    }

    /** HTML interaktif (`GenAIaeacdsnwHtmlPrimitive`) + optional teks di bawahnya. */
    addHtml(payload, { text, trustedSources = ['hirara.dev'] } = {}) {
        if (typeof payload !== 'string' || !payload.trim()) {
            throw new TypeError('HTML payload must be a non-empty string')
        }
        const sources = Array.isArray(trustedSources) ? trustedSources.map(String) : [String(trustedSources)]
        this._pushItem({ jenis: 'html', payload, trusted_sources: sources, text })
        return this
    }

    /** Sumber referensi (`GenAISearchResultPrimitive`) — sama dengan `AIRich.addSource`. */
    /** Pill saran (GenAIFollowUpSuggestionPillPrimitive) — mis. daftar genre. */
    addSuggest(texts = [], { scroll = true } = {}) {
        const daftar = (Array.isArray(texts) ? texts : [texts])
            .map((t) => String(t ?? '').trim())
            .filter(Boolean)
        if (!daftar.length) return this
        this._pushItem({ jenis: 'suggest', suggest: daftar, scroll })
        return this
    }

    addSource(sources = []) {
        if (!Array.isArray(sources)) throw new TypeError('Sources must be an array')
        if (!sources.length) return this
        this._pushItem({ jenis: 'sumber', sources })
        return this
    }

    /**
     * Teks catatan kecil + submessage type 2.
     * Pakai `GenAIMarkdownTextUXPrimitive`, BUKAN `GenAIMetadataTextPrimitive`:
     * di device, `GenAIMetadataTextPrimitive`/`FOATextPrimitive` bikin klien balas
     * "your version of WhatsApp doesn't support it" (TES `;;tesgenai group:chrome`).
     * Markdown text terbukti render di semua bubble.
     */
    addTip(text) {
        this._pushItem({ jenis: 'tip', text: String(text ?? '') })
        return this
    }

    /** Teks metadata tanpa submessage (pakai markdown — lihat catatan `addTip`). */
    addMetadata(text) {
        this._pushItem({ jenis: 'metadata', text: String(text ?? '') })
        return this
    }

    /** Suggestion pill — `scroll: false` pakai layout ActionRow (sama dengan AIRich). */
    addSuggest(suggestion, { scroll = true } = {}) {
        const arr = Array.isArray(suggestion) ? suggestion : [suggestion]
        if (!arr.length || !arr.every((v) => typeof v === 'string')) {
            throw new TypeError('Suggestion must be a string or array of strings')
        }
        this._pushItem({ jenis: 'suggest', suggest: arr, scroll })
        return this
    }

    /** Reels (`GenAIReelPrimitive` + submessage type 9) — sama dengan `AIRich.addReels`. */
    addReels(reelsItems = []) {
        const items = Array.isArray(reelsItems) ? reelsItems : [reelsItems]
        if (!items.length) return this
        this._pushItem({ jenis: 'reels', items })
        return this
    }

    /** Section mentah (hasil `layoutRich()` / `.items` AIRich) — sama dengan `AIRich.addSection`. */
    addSection(section) {
        if (section === undefined || section === null) throw new Error('At least one section is required')
        this._pushItem({ jenis: 'section', section })
        return this
    }

    /**
     * Sheet HTML native ("See details") — sama dengan `AIRich.addNative`.
     * Beda dengan `addSheet()` (yang hidup di mode envelope), yang ini masuk mode
     * sections: layar ikut `embedded_screens`, dan `fullscreen: true` menambah tile
     * `GenAIBotProgressStatusPrimitive` yang membuka layarnya full screen.
     */
    addNative(title, payload, { tabHeader = 'Details', url = 'https://nixel.dev', trustedSources = ['nixel.dev'], height, fullscreen = false } = {}) {
        if (!payload) return this
        this._screens.push({
            title: title || 'Preview',
            tabHeader,
            html: payload,
            url,
            trustedSources,
            height: height ? String(height) : undefined,
            fullscreen: !!fullscreen
        })
        return this
    }

    // ── render section (dipakai payload() mode sections) ────────────────────

    /** Daftarkan media hasil upload ke `_uploads` (dedupe by id) buat `mediaDetailsMetadataList`. */
    _daftarMedia(f) {
        if (!f?.id) return f
        if (!this._uploads.some((u) => u.id === f.id)) {
            this._uploads.push({
                id: f.id,
                mediaDetailsMetadata: f.media,
                highResMedia: f.media,
                previewMedia: f.media
            })
        }
        return f
    }

    /**
     * Tentukan mode payload:
     *   - produk/dokumen: ada primitive sections keras (tabel `diSections`,
     *     `addNative`, dll) → `sections`; ada media/tabel `diTeks`/`addSheet`
     *     → `gabungan`; selain itu → `kartu`.
     *   - tanpa produk/dokumen: `envelopeKeras` (tabel `diTeks`/`addSheet`) +
     *     `sectionsKeras` = campuran terlarang → throw; envelopeKeras → `envelope`;
     *     sectionsKeras (termasuk media: gambar/audio/video dirender di sections)
     *     atau tanpa media → `sections`; media saja → `envelope` (jalur lama).
     */
    _mode() {
        const itemSections = ['kode', 'html', 'sumber', 'tip', 'metadata', 'suggest', 'reels', 'section', 'prim']
        const punyaMedia = this._items.some((it) => it.jenis === 'gambar' || it.jenis === 'audio' || it.jenis === 'video')
        const tabelTeks = this._items.some((it) => it.jenis === 'tabel' && it.diTeks)
        const sectionsKeras = this._items.some((it) => itemSections.includes(it.jenis)
            || (it.jenis === 'tabel' && it.diSections)) || this._screens.length > 0
        const envelopeKeras = tabelTeks || this._sheets.length > 0

        if (this._produk.length || this._dokumen.length) {
            if (sectionsKeras) return 'sections'
            if (punyaMedia || envelopeKeras) return 'gabungan'
            return 'kartu'
        }

        if (envelopeKeras) {
            if (sectionsKeras) {
                throw new Error('primitive sections (kode/html/source/native/dll) cuma jalan di mode sections — jangan digabung dengan foto/audio/video atau tabel display_text di satu pesan; kirim pakai RichForward terpisah')
            }
            return 'envelope'
        }
        if (sectionsKeras || !punyaMedia) return 'sections'
        return 'envelope'
    }

    /** Render satu item sections jadi `{ sections, submessages }`. */
    async _itemSections(it) {
        if (it.jenis === 'teks') {
            const { text, inline_entities } = extractIE(it.text, {
                hyperlink: it.hyperlink !== false,
                citation: it.citation !== false,
                latex: it.latex !== false
            })
            return {
                sections: [singleRich({
                    text,
                    ...(inline_entities.length && { inline_entities }),
                    __typename: 'GenAIMarkdownTextUXPrimitive'
                })],
                submessages: [teksSub(it.text)]
            }
        }

        if (it.jenis === 'tabel') {
            const t = tabelRich(it.tabel, { hasHeaderRow: it.header })
            return t ? { sections: [t.section], submessages: [t.submessage] } : { sections: [] }
        }

        // Gambar di sections: `GenAIImagePrimitive { full_image, preview_image }`
        // + submessage INLINE_IMAGE (3). Media sudah di-upload di `prepare()`.
        if (it.jenis === 'gambar') {
            const f = it.file
            if (!f) return { sections: [] }
            this._daftarMedia(f)
            const media = { url: f.url, mime_type: f.mimetype || it.mimetype || 'image/jpeg' }
            return {
                sections: [singleRich({
                    __typename: 'GenAIImagePrimitive',
                    full_image: media,
                    preview_image: media
                })],
                submessages: [{
                    messageType: 3,
                    imageMetadata: {
                        imageUrl: { imagePreviewUrl: f.url, imageHighResUrl: f.url, sourceUrl: f.url },
                        imageText: String(it.alt ?? ''),
                        // 0 = LEADING, 1 = TRAILING, 2 = CENTER
                        alignment: 2
                    }
                }]
            }
        }

        // Audio/video di sections: kartu file `GenAIFilePrimitive` (upload document
        // di `prepare()`), karena belum ada primitive pemutar audio sections.
        if (it.jenis === 'audio' || it.jenis === 'video') {
            const f = it.file
            if (!f) return { sections: [] }
            this._daftarMedia(f)
            const label = it.jenis === 'audio' ? 'Audio' : 'Video'
            const title = it.alt || label
            const sub = teksSub(title)
            return {
                sections: [singleRich({
                    __typename: 'GenAIFilePrimitive',
                    url: f.url,
                    title,
                    subtitle: `${f.mimetype} · ${(f.size / 1024).toFixed(0)} KB`,
                    file_extension: ekstensiFile(it, f),
                    file_length: f.size,
                    page_count: 0
                })],
                submessages: sub ? [sub] : []
            }
        }

        if (it.jenis === 'kode') {
            const blocks = tokenizeCode(it.code)
            return {
                sections: [singleRich({
                    code: it.code,
                    language: it.language.toUpperCase(),
                    code_blocks: blocks,
                    __typename: 'GenAICodeUXPrimitive'
                })],
                submessages: [{
                    messageType: 5,
                    codeMetadata: {
                        codeLanguage: it.language,
                        codeBlocks: blocks.map((b) => ({ highlightType: mapHighlightType(b.type), codeContent: b.content }))
                    }
                }]
            }
        }

        if (it.jenis === 'html') {
            return {
                sections: [singleRich({
                    __typename: 'GenAIaeacdsnwHtmlPrimitive',
                    payload: it.payload,
                    trusted_sources: it.trusted_sources
                })],
                submessages: it.text ? [teksSub(it.text)] : []
            }
        }

        if (it.jenis === 'sumber') {
            return {
                sections: [singleRich({ sources: it.sources.map(bangunSumber), __typename: 'GenAISearchResultPrimitive' })],
                submessages: []
            }
        }

        if (it.jenis === 'tip') {
            return {
                sections: [singleRich({ text: it.text, __typename: 'GenAIMarkdownTextUXPrimitive' })],
                submessages: [teksSub(it.text)]
            }
        }

        if (it.jenis === 'metadata') {
            return { sections: [singleRich({ text: it.text, __typename: 'GenAIMarkdownTextUXPrimitive' })] }
        }

        if (it.jenis === 'suggest') {
            const suggest = it.suggest.map((text) => ({
                prompt_text: text,
                prompt_type: 'SUGGESTED_PROMPT',
                __typename: 'GenAIFollowUpSuggestionPillPrimitive'
            }))
            const layout = suggest.length === 1 ? 'Single' : it.scroll ? 'HScroll' : 'ActionRow'
            return {
                sections: [layoutRich(layout, layout === 'Single' ? suggest[0] : suggest, { __typename: 'GenAIUnifiedResponseSection' })]
            }
        }

        if (it.jenis === 'reels') {
            const reels = it.items.map(bangunReel)
            return {
                sections: [layoutRich('HScroll', reels)],
                submessages: [{
                    messageType: 9,
                    contentItemsMetadata: {
                        contentType: 1,
                        itemsMetadata: reels.map((r) => ({
                            reelItem: {
                                title: r.creator ?? '',
                                profileIconUrl: r.avatar_url,
                                thumbnailUrl: r.thumbnail_url,
                                videoUrl: r.reels_url
                            }
                        }))
                    }
                }]
            }
        }

        if (it.jenis === 'section') return { sections: daftar(it.section) }

        if (it.jenis === 'prim') {
            // Jalur RISET: `data.__raw` = primitive mentah yang dipakai apa adanya
            // (buat `;;tesgenai varian` nyoba beberapa bentuk field tanpa nambah
            // method). `data.__sub` = submessage opsional yang mau ikut.
            if (it.data?.__raw) {
                const sub = it.data.__sub ?? null
                return { sections: [layoutRich('Single', it.data.__raw)], submessages: sub ? [sub] : [] }
            }
            const ctx = { client: this.client, media: this._uploads }
            const desc = await PRIMITIF[it.nama](it.data, ctx)
            const sections = desc.sections ?? (desc.primitives
                ? [layoutRich(desc.layout, desc.primitives)]
                : [layoutRich('Single', desc.primitive)])
            const prim = sections[0]?.view_model?.primitive ?? sections[0]?.view_model
            const sub = desc.sections ? desc.sub : subPrimitif(it.nama, it.data, prim)
            return { sections, submessages: sub ? [sub] : [] }
        }

        return { sections: [] }
    }

    /** Upload media untuk `addPrimitive` (sumber/kartu) — gagal = field undefined. */
    async _preparePrimMedia() {
        for (const it of this._items) {
            if (it.jenis === 'sumber') {
                for (const s of it.sources) {
                    const o = Array.isArray(s) ? { icon: s[0], url: s[1], title: s[2], subtitle: s[3] } : s
                    o._favicon = await amanMedia(this.client, o.favicon ?? o.icon, 'image/jpeg', this._uploads)
                }
            }
            if (it.jenis === 'reels') {
                for (const r of it.items) {
                    r._thumbnail = await amanMedia(this.client, r.thumbnailUrl ?? r.thumbnail, 'image/jpeg', this._uploads)
                    r._avatar = await amanMedia(this.client, r.profileIconUrl ?? r.profile_url ?? r.profile, 'image/jpeg', this._uploads)
                }
            }
            if (it.jenis === 'prim' && it.nama === 'post') {
                for (const p of it.data.items ?? it.data.post ?? listaDari(it.data)) {
                    p._profile_picture = await amanMedia(this.client, p.profile_picture_url ?? p.profile_url ?? p.profile, 'image/jpeg', this._uploads)
                    p._thumbnail = await amanMedia(this.client, p.thumbnail_url ?? p.thumbnail, 'image/jpeg', this._uploads)
                    p._footer_icon = await amanMedia(this.client, p.footer_icon, 'image/jpeg', this._uploads)
                }
            }
            if (it.jenis === 'prim' && it.nama === 'reel') {
                for (const r of it.data.items ?? it.data.reel ?? listaDari(it.data)) {
                    r._thumbnail = await amanMedia(this.client, r.thumbnailUrl ?? r.thumbnail, 'image/jpeg')
                    r._avatar = await amanMedia(this.client, r.profileIconUrl ?? r.profile_url ?? r.profile, 'image/jpeg')
                }
            }
        }
    }

    /** Upload semua media. Dipanggil otomatis oleh send(); aman dipanggil manual. */
    async prepare() {
        if (this._siap) return this
        const mode = this._mode()
        // Foto JANGAN satu folder dengan audio v2: klien menganggap semua media di
        // `podcasts/podcast-track-<stamp>/` sebagai satu bundel podcast, jadi fotonya
        // ditelan kartu podcast-nya (TES Z2b: hilang; TES Z2a: foto di path biasa +
        // audio v2 → foto MUNCUL di atas player).
        const adaPodcast = this._items.some((it) => it.jenis === 'audio' && (it.gaya || PEMAIN.v1) === PEMAIN.v2)
        let nomorMedia = 0
        for (const it of this._items) {
            if (it.jenis !== 'gambar' && it.jenis !== 'audio' && it.jenis !== 'video') continue
            const jenis = it.jenis === 'gambar' ? 'image' : it.jenis
            const urutan = ++nomorMedia
            const path = it.sandboxPath
                || (jenis === 'image'
                    ? (adaPodcast
                        ? jalurFotoBiasa(`foto-${urutan}`, this._stamp)
                        : jalurFoto(`foto-${urutan}`, this._stamp))
                    : jenis === 'video'
                        ? jalurVideo(this._stamp)
                        : jalurAudio(it.gaya || PEMAIN.v1, this._stamp))
            // Satu media gagal (URL mati / upload ditolak) TIDAK boleh membatalkan
            // seluruh pesan: item dilewati, teks & sheet tetap terkirim.
            try {
                const buf = await ambilBuffer(it.sumber)
                if (!buf?.length) throw new Error('buffer kosong')
                if (mode === 'sections' && (it.jenis === 'audio' || it.jenis === 'video')) {
                    // Audio/video mode sections = kartu file GenAIFilePrimitive
                    // → upload sebagai document + fileName (wajib buat kartu file).
                    it.file = await uploadRich(this.client, buf, {
                        jenis: 'document',
                        mimetype: it.mimetype,
                        sandboxPath: path,
                        fileName: path.split('/').pop()
                    })
                } else {
                    it.file = await uploadRich(this.client, buf, { jenis, mimetype: it.mimetype, sandboxPath: path })
                }
            } catch (err) {
                console.log(`[richforward] media "${it.alt}" dilewati: ${err?.message || err}`)
            }
        }
        // Gambar kartu produk: upload terpisah, disimpan di item._file.
        for (const item of this._produk) {
            const sumber = item.image_url ?? item.image?.url ?? item.image
            if (!sumber) continue
            const path = `sandbox://workspace/your_files/jarvis/produk-${Date.now()}-${randomBytes(3).toString('hex')}.jpg`
            try {
                const buf = await ambilBuffer(sumber)
                if (!buf?.length) throw new Error('buffer kosong')
                item._file = await uploadRich(this.client, buf, {
                    jenis: 'image',
                    mimetype: item.mimetype || 'image/jpeg',
                    sandboxPath: path
                })
            } catch (err) {
                console.log(`[richforward] gambar produk "${item.title ?? '-'}" dilewati: ${err?.message || err}`)
            }
        }
        // Dokumen: file di-upload sebagai document (+ cover kalau ada).
        for (const [i, item] of this._dokumen.entries()) {
            const sumber = item.file ?? item.buffer ?? item.data
            if (!sumber) continue
            const fileName = item.fileName || item.namaFile || `dokumen-${i + 1}`
            try {
                const buf = await ambilBuffer(sumber)
                if (!buf?.length) throw new Error('buffer kosong')
                item._file = await uploadRich(this.client, buf, {
                    jenis: 'document',
                    mimetype: item.mimetype || 'application/pdf',
                    sandboxPath: `sandbox://workspace/your_files/jarvis/${fileName}`,
                    fileName
                })
            } catch (err) {
                console.log(`[richforward] dokumen "${item.title ?? '-'}" dilewati: ${err?.message || err}`)
            }
            const coverSumber = item.cover
            if (coverSumber) {
                try {
                    const bufCover = await ambilBuffer(coverSumber)
                    item._cover = await uploadRich(this.client, bufCover, {
                        jenis: 'image',
                        mimetype: 'image/jpeg',
                        sandboxPath: `sandbox://workspace/your_files/jarvis/cover-dok-${i + 1}.jpg`
                    })
                } catch (err) {
                    console.log(`[richforward] cover dokumen "${item.title ?? '-'}" dilewati: ${err?.message || err}`)
                }
            }
        }

        // Media di dalam primitive/source/reels: di-resolve SEKALI di sini lalu
        // dipakai `payload()`. Buffer/path lokal → upload crypto; URL http(s)
        // apa adanya (sama seperti addImage/addVideo AIRich: URL publik dipakai
        // langsung, CDN WA terenkripsi nggak bisa dipakai kartu Imagine).
        // Gagal satu media jangan gagalkan pesan: field-nya jadi undefined.
        await this._preparePrimMedia()

        this._siap = true
        return this
    }

    /**
     * Susun payload (tanpa kirim). `prepare()` harus sudah jalan kalau ada media.
     * Selalu Promise karena mode sections meresolve media async.
     */
    async payload() {
        const mode = this._mode()
        if (mode === 'kartu') return await this.payloadKartu()
        if (mode === 'gabungan') return await this.payloadGabungan()
        if (mode === 'envelope') return this.payloadEnvelope()
        return await this.payloadSections()
    }

    /**
     * Mode ENVELOPE (lama, TIDAK diubah): foto/audio/video + teks + tabel `diTeks`
     * + sheet HTML → `forwardOrigin: 5` + `passthrough_payload.jarvis_envelope` +
     * `display_text`. Bentuk inilah yang terbukti render di device.
     */
    payloadEnvelope() {
        const sections = []
        const submessages = []
        const files = []
        let displayText = this._caption || ''

        for (const it of this._items) {
            if (it.jenis === 'teks') {
                sections.push(textSection(it.text))
                displayText += `${displayText ? '\n\n' : ''}${it.text}`
            } else if (it.jenis === 'tabel') {
                const t = tabelRich(it.tabel, { hasHeaderRow: it.header })
                if (!t) continue
                if (it.diTeks) {
                    displayText += `${displayText ? '\n\n' : ''}${tabelMarkdown(it.tabel, it.header)}`
                } else {
                    sections.push(t.section)
                    submessages.push(t.submessage)
                }
            } else if (it.jenis === 'gambar' || it.jenis === 'audio' || it.jenis === 'video') {
                if (!it.file) continue // media gagal di-prepare → lewati, jangan gagalkan pesan
                const label = it.jenis === 'gambar' ? 'Photo' : it.jenis === 'video' ? 'Video' : 'Audio'
                sections.push(textSection(`${label}: \u2068${it.alt}\u2069`))
                displayText += `${displayText ? '\n\n' : ''}![${it.alt}](${it.file.path})`
                files.push(it)
            }
        }
        sections.push(textSection('Media in this message can be viewed in \u2068WhatsApp\u2069 on a device that supports it.'))

        const unified = {
            response_id: 'lain-' + Date.now().toString(36),
            sections,
            __typename: ROOT_TYPENAME,
            ...(this._sheets.length
                ? { embedded_screens: this._sheets.map((sc, i) => buatScreenHtml(sc.html, { ...sc, idTab: i })) }
                : {}),
            passthrough_payload: {
                __typename: 'iEnzCommandTestAuthJobFetch',
                envelope_schema_version: '1',
                jarvis_envelope: buildEnvelope(files.map((f) => f.file), displayText)
            }
        }

        return {
            messageContextInfo: {
                messageSecret: randomBytes(32),
                botMetadata: {
                    // WA memverifikasi metadata bot lewat ini. Dump AI Rich asli
                    // (crm-20261219104921.txt) SELALU bawa verificationMetadata —
                    // tanpa itu media di kartu dianggap tidak terverifikasi
                    // (gejala: "Click download"). Owner 19 Des.
                    ...(this._verifikasi() ? { verificationMetadata: this._verifikasi() } : {}),
                    botResponseId: String(Date.now()),
                    ...(files.length
                        ? {
                            unifiedResponseMutation: {
                                mediaDetailsMetadataList: files.map((f) => ({
                                    id: f.file.id,
                                    highResMedia: f.file.media,
                                    previewMedia: f.file.media
                                }))
                            }
                        }
                        : {})
                },
                limitSharingV2: {
                    sharingLimited: false,
                    trigger: 1,
                    limitSharingSettingTimestamp: Date.now(),
                    initiatedByMe: true
                }
            },
            botForwardedMessage: {
                message: {
                    richResponseMessage: {
                        messageType: 1,
                        ...(submessages.length ? { submessages } : {}),
                        unifiedResponse: { data: Buffer.from(JSON.stringify(unified), 'utf8') },
                        contextInfo: {
                            forwardingScore: 2,
                            isForwarded: true,
                            forwardedAiBotMessageInfo: { botJid: this.botJid },
                            forwardOrigin: 5,
                            ...(this.title ? { botMessageSharingInfo: { forwardScore: 2 } } : {}),
                            ...(this._contextInfo ?? {})
                        }
                    }
                }
            }
        }
    }

    /**
     * Mode GABUNGAN (SATU bubble, `forwardOrigin: 4`): kartu produk/dokumen +
     * foto/audio/video + teks + tabel `diTeks` + sheet HTML.
     *
     * Kenapa bisa nyatu (pola yang sama dengan `AIRich.setRichMedia()`):
     * `unifiedResponse.data` (base64) memuat tiga saudara sekaligus —
     *   • `sections`            : kartu produk (atas) + primitive + kartu dokumen (bawah)
     *   • `embedded_screens`    : sheet HTML (`addSheet`/`addNative`)
     *   • `passthrough_payload` : `jarvis_envelope` (foto+audio/video) dengan
     *                             `display_text` berisi teks + markdown tabel
     * `mediaDetailsMetadataList` wajib mendaftar SEMUA media (cover produk,
     * file+cover dokumen, foto/audio/video envelope) + `messageSecret` 32 byte.
     */
    async payloadGabungan() {
        const sections = []
        const submessages = []
        const mediaList = []
        const files = []
        let displayText = this._caption || ''

        // 1) Kartu produk di paling atas sections.
        for (const item of this._produk) {
            const f = item._file
            if (!f) continue
            sections.push(singleRich({
                title: item.title,
                brand: item.brand,
                price: item.price,
                sale_price: item.sale_price,
                product_url: item.product_url ?? item.url,
                image: { url: f.url },
                additional_images: [{ url: f.url }],
                __typename: 'GenAIProductItemCardPrimitive'
            }))
            mediaList.push({ id: f.id, mediaDetailsMetadata: f.media, highResMedia: f.media, previewMedia: f.media })
        }

        if (this._body) sections.push(textSection(this._body))
        if (this._subtitle) sections.push(textSection(this._subtitle))

        // 2) Item campuran: teks/tabel diTeks/media → display_text envelope;
        //    primitive sections → sections.
        for (const it of this._items) {
            if (it.jenis === 'teks') {
                displayText += `${displayText ? '\n\n' : ''}${it.text}`
                continue
            }
            if (it.jenis === 'tabel') {
                const t = tabelRich(it.tabel, { hasHeaderRow: it.header })
                if (!t) continue
                if (it.diTeks) {
                    displayText += `${displayText ? '\n\n' : ''}${tabelMarkdown(it.tabel, it.header)}`
                } else {
                    sections.push(t.section)
                    submessages.push(t.submessage)
                }
                continue
            }
            if (it.jenis === 'gambar' || it.jenis === 'audio' || it.jenis === 'video') {
                if (!it.file) continue
                displayText += `${displayText ? '\n\n' : ''}![${it.alt}](${it.file.path})`
                files.push(it)
                continue
            }
            const hasil = await this._itemSections(it)
            sections.push(...hasil.sections)
            if (hasil.submessages?.length) submessages.push(...hasil.submessages)
        }

        // Tanpa media (mis. kartu + sheet + teks saja): display_text nggak punya
        // envelope buat ditempeli, jadi teks/tabel diTeks masuk sebagai section.
        if (!files.length && displayText) sections.push(textSection(displayText))

        // Media envelope (foto/audio/video) wajib masuk mediaDetailsMetadataList
        // bareng kartu — tanpa ini klien nggak punya crypto buat media jarvis.
        for (const it of files) {
            if (!it.file) continue
            mediaList.push({ id: it.file.id, highResMedia: it.file.media, previewMedia: it.file.media })
        }

        // 3) Kartu dokumen di paling bawah sections.
        for (const item of this._dokumen) {
            const f = item._file
            if (!f) continue
            const cover = item._cover
            sections.push(singleRich({
                __typename: 'GenAIFilePrimitive',
                url: f.url,
                title: item.title || f.path.split('/').pop(),
                subtitle: item.subtitle || `${f.mimetype} · ${(f.size / 1024).toFixed(0)} KB`,
                file_extension: ekstensiFile(item, f),
                file_length: f.size,
                page_count: Number(item.pageCount) || 0,
                ...(cover ? { preview_image: { url: cover.url, width: 512, height: 512, file_length: cover.size } } : {})
            }))
            mediaList.push({ id: f.id, mediaDetailsMetadata: f.media, highResMedia: f.media, previewMedia: cover?.media ?? f.media })
            if (cover) {
                mediaList.push({ id: cover.id, mediaDetailsMetadata: cover.media, highResMedia: cover.media, previewMedia: cover.media })
            }
        }

        for (const up of this._uploads) {
            if (mediaList.some((m) => m.id === up.id)) continue
            mediaList.push(up)
        }

        if (this._footer) sections.push(singleRich({ text: this._footer, __typename: 'GenAIMarkdownTextUXPrimitive' }))
        if (!sections.length && !files.length) sections.push(textSection(''))

        // Sheet HTML: addSheet (mode envelope lama) + addNative (mode sections).
        const layar = [
            ...this._sheets.map((sc) => ({ ...sc, fullscreen: false })),
            ...this._screens
        ]
        const embeddedScreens = layar.map((sc, i) => {
            const { height, fullscreen, ...sisa } = sc
            return buatScreenHtml(sc.html, { ...sisa, idTab: i, height })
        })

        // `autodl` diterapkan SEBELUM encode.
        if (this.autodl) {
            terapkanAutodl(sections)
            for (const m of mediaList) terapkanAutodl(m)
        }

        const unified = {
            response_id: 'lain-' + Date.now().toString(36),
            sections,
            ...(embeddedScreens.length ? { embedded_screens: embeddedScreens } : {}),
            ...(files.length
                ? {
                    passthrough_payload: {
                        __typename: 'iEnzCommandTestAuthJobFetch',
                        envelope_schema_version: '1',
                        jarvis_envelope: buildEnvelope(files.map((f) => f.file), displayText)
                    }
                }
                : {})
        }

        // Resep payload = persis `AIRich.build()` (messagebuilder.js):
        //  - `unifiedResponse.data` = base64 dari `Toolkit.stringifyEscaped(obj)`
        //  - `submessages` SELALU array (boleh kosong)
        //  - `botMetadata.messageDisclaimerText` + `botResponseId` UUID
        //  - `messageSecret` + `mediaDetailsMetadataList` hanya kalau ada media
        //  - `forwardingScore` = skorForwardAktif(), `forwardOrigin: 4`
        // Sengaja TANPA edit pass (media di editedMessage ditolak klien).
        const adaMedia = mediaList.length > 0
        const verif = this._verifikasi()
        const rich = {
            messageType: 1,
            submessages,
            unifiedResponse: { data: Buffer.from(stringifyEscaped(unified)).toString('base64') },
            contextInfo: {
                forwardingScore: skorForwardAktif(),
                isForwarded: true,
                forwardedAiBotMessageInfo: { botJid: this.botJid },
                forwardOrigin: 4,
                ...(this._contextInfo ?? {})
            }
        }

        return {
            messageContextInfo: {
                deviceListMetadata: {},
                deviceListMetadataVersion: 2,
                ...(adaMedia ? { messageSecret: this._secret() } : {}),
                botMetadata: {
                    messageDisclaimerText: this.title,
                    ...(verif ? { verificationMetadata: verif } : {}),
                    botResponseId: randomUUID(),
                    ...(adaMedia ? { unifiedResponseMutation: { mediaDetailsMetadataList: mediaList } } : {})
                }
            },
            ...(this.bungkus === 'plain'
                ? { richResponseMessage: rich }
                : { botForwardedMessage: { message: { richResponseMessage: rich } } })
        }
    }

    /**
     * Mode SECTIONS: semua primitive AIRich (`addCode`, `addHtml`, `addSource`,
     * `addTip`, `addMetadata`, `addSuggest`, `addReels`, `addSection`, `addNative`,
     * `addPrimitive`) dalam SATU stanza, `forwardOrigin: 4`, `unifiedResponse.data`
     * = base64 JSON `{response_id, sections}`, `messageSecret` + proof (+
     * `mediaDetailsMetadataList` kalau ada media hasil upload). TANPA edit pass.
     */
    async payloadSections() {
        const sections = []
        const submessages = []
        const mediaList = []

        if (this._body) sections.push(textSection(this._body))
        if (this._subtitle) sections.push(textSection(this._subtitle))

        // Urutan section = urutan pemanggilan addProduct/addDokumen/addImage/dll
        // (menu type 4: produk → foto → audio → teks/tabel → sheet → dokumen).
        for (const ent of this._urutan) {
            if (ent.t === 'produk') {
                const item = ent.item
                const f = item._file
                if (!f) continue
                sections.push(singleRich({
                    title: item.title,
                    brand: item.brand,
                    price: item.price,
                    sale_price: item.sale_price,
                    product_url: item.product_url ?? item.url,
                    image: { url: f.url },
                    additional_images: [{ url: f.url }],
                    __typename: 'GenAIProductItemCardPrimitive'
                }))
                // mediaDetailsMetadata WAJIB, sama kayak cabang dokumen — tanpa itu
                // gambar kartu nggak ke-resolve dan kartunya nggak render.
                mediaList.push({
                    id: f.id,
                    mediaDetailsMetadata: f.media,
                    highResMedia: f.media,
                    previewMedia: f.media
                })
                continue
            }
            if (ent.t === 'dokumen') {
                const item = ent.item
                const f = item._file
                if (!f) continue
                const cover = item._cover
                sections.push(singleRich({
                    __typename: 'GenAIFilePrimitive',
                    url: f.url,
                    title: item.title || f.path.split('/').pop(),
                    subtitle: item.subtitle || `${f.mimetype} · ${(f.size / 1024).toFixed(0)} KB`,
                    file_extension: ekstensiFile(item, f),
                    file_length: f.size,
                    page_count: Number(item.pageCount) || 0,
                    ...(cover ? { preview_image: { url: cover.url, width: 512, height: 512, file_length: cover.size } } : {})
                }))
                mediaList.push({ id: f.id, mediaDetailsMetadata: f.media, highResMedia: f.media, previewMedia: cover?.media ?? f.media })
                if (cover) mediaList.push({ id: cover.id, mediaDetailsMetadata: cover.media, highResMedia: cover.media, previewMedia: cover.media })
                continue
            }
            const hasil = await this._itemSections(ent.item)
            sections.push(...hasil.sections)
            if (hasil.submessages?.length) submessages.push(...hasil.submessages)
        }
        // Media primitive yang di-upload dari buffer (imageprim/video/thumbnail/post)
        // ikut didaftarkan — tanpa ini klien nggak bisa mendekripsi `jarvis-media://`.

        for (const up of this._uploads) {
            if (mediaList.some((m) => m.id === up.id)) continue
            mediaList.push(up)
        }

        // Footer pakai markdown: `GenAIMetadataTextPrimitive` ditolak klien (lihat addTip).
        if (this._footer) sections.push(singleRich({ text: this._footer, __typename: 'GenAIMarkdownTextUXPrimitive' }))

        // Tile fullscreen: satu-satunya yang bikin sheet kebuka FULL SCREEN
        // (tanpa tile ini sheet cuma half sheet) — sama dengan AIRich.
        // PENTING (payload lapangan AIRich): mode fullscreen WAJIB pakai botJid
        // '0@bot' + `richResponseSourcesMetadata`. Kalau tidak, klien cuma
        // menggambar tile progress-nya dan isi lain kelihatan KOSONG (TES X4).
        const adaFullscreen = this._screens.some((sc) => sc.fullscreen)
        if (adaFullscreen) {
            sections.unshift(singleRich({
                __typename: 'GenAIBotProgressStatusPrimitive',
                title: this.title || 'Buka Detail',
                is_in_progress: true
            }, { __typename: 'GenAIUnifiedResponseSection' }))
        }

        // addNative (sections) + addSheet (envelope) sama-sama jadi embedded_screens
        // supaya addSheet nggak hilang kalau kebetulan digabung item sections.
        const layar = [
            ...this._sheets.map((sc) => ({ ...sc, fullscreen: false })),
            ...this._screens
        ]
        const embeddedScreens = layar.map((sc, i) => {
            const { height, fullscreen, ...sisa } = sc
            return buatScreenHtml(sc.html, { ...sisa, idTab: i, height })
        })

        if (!sections.length) sections.push(textSection(''))

        // `autodl` diterapkan SEBELUM base64 (mutasi sesudah encode nggak ngaruh).
        if (this.autodl) {
            terapkanAutodl(sections)
            for (const m of mediaList) terapkanAutodl(m)
        }

        const unified = {
            response_id: 'lain-' + Date.now().toString(36),
            sections,
            ...(embeddedScreens.length ? { embedded_screens: embeddedScreens } : {})
        }

        return {
            messageContextInfo: {
                deviceListMetadata: {},
                deviceListMetadataVersion: 2,
                messageSecret: this._secret(),
                botMetadata: {
                    ...(adaFullscreen ? { richResponseSourcesMetadata: {} } : {}),
                    ...(this._verifikasi() ? { verificationMetadata: this._verifikasi() } : {}),
                    botResponseId: String(Date.now()),
                    ...(mediaList.length ? { unifiedResponseMutation: { mediaDetailsMetadataList: mediaList } } : {})
                }
            },
            ...(this.bungkus === 'plain'
                ? {
                    richResponseMessage: {
                        messageType: 1,
                        ...(submessages.length ? { submessages } : {}),
                        unifiedResponse: { data: Buffer.from(JSON.stringify(unified)).toString('base64') },
                        contextInfo: {
                            forwardingScore: 1,
                            isForwarded: true,
                            forwardedAiBotMessageInfo: { botJid: adaFullscreen ? '0@bot' : this.botJid },
                            forwardOrigin: 4,
                            ...(this._contextInfo ?? {})
                        }
                    }
                }
                : {
                    botForwardedMessage: {
                        message: {
                            richResponseMessage: {
                                messageType: 1,
                                ...(submessages.length ? { submessages } : {}),
                                unifiedResponse: { data: Buffer.from(JSON.stringify(unified)).toString('base64') },
                                contextInfo: {
                                    forwardingScore: 1,
                                    isForwarded: true,
                                    // Fullscreen (tile "See details") WAJIB botJid 0@bot —
                                    // payload lapangan AIRich; kalau tidak, isi bubble kosong.
                                    forwardedAiBotMessageInfo: {
                                        botJid: adaFullscreen ? '0@bot' : this.botJid
                                    },
                                    forwardOrigin: 4,
                                    ...(this._contextInfo ?? {})
                                }
                            }
                        }
                    }
                })
        }
    }

    /** `verificationMetadata` sesuai opsi `proof` (lihat konstruktor). */
    _verifikasi() {
        if (this.proof === 'tanpa') return null
        if (this.proof === 'kosong') return { proofs: [] }
        // 'meta' = proof ASLI hasil ekstrak (pasangan signature↔botJid↔secret).
        if (this.proof === 'meta') return { proofs: [{ ...META_PROOF }] }
        return proofAcak()
    }

    /** `messageSecret` 32 byte: acak, atau yang berpasangan dengan proof META. */
    _secret() {
        return this.messageSecret === 'meta' ? Buffer.from(META_MESSAGE_SECRET, 'base64') : randomBytes(32)
    }

    /**
     * Payload "mode kartu": kartu produk di `sections`, crypto di
     * `mediaDetailsMetadataList`, `forwardOrigin: 4`, SATU stanza (bentuk TES Q3).
     */
    async payloadKartu() {
        const produk = this._produk.map((item) => {
            const f = item._file
            return {
                title: item.title,
                brand: item.brand,
                price: item.price,
                sale_price: item.sale_price,
                product_url: item.product_url ?? item.url,
                ...(f ? { image: { url: f.url }, additional_images: [{ url: f.url }] } : { additional_images: [] }),
                __typename: 'GenAIProductItemCardPrimitive'
            }
        })

        const sections = []
        if (produk.length) {
            sections.push(produk.length > 1
                ? { view_model: { primitives: produk, __typename: 'GenAIHScrollLayoutViewModel' } }
                : { view_model: { primitive: produk[0], __typename: 'GenAISingleLayoutViewModel' } })
        }

        // Kartu dokumen: satu section GenAIFilePrimitive per file.
        for (const item of this._dokumen) {
            const f = item._file
            if (!f) continue
            const cover = item._cover
            sections.push({
                view_model: {
                    __typename: 'GenAISingleLayoutViewModel',
                    primitive: {
                        __typename: 'GenAIFilePrimitive',
                        url: f.url,
                        title: item.title || f.path.split('/').pop(),
                        subtitle: item.subtitle || `${f.mimetype} · ${(f.size / 1024).toFixed(0)} KB`,
                        file_extension: ekstensiFile(item, f),
                        file_length: f.size,
                        page_count: Number(item.pageCount) || 0,
                        ...(cover
                            ? { preview_image: { url: cover.url, width: 512, height: 512, file_length: cover.size } }
                            : {})
                    }
                }
            })
        }
        const submessages = [{
            messageType: 2,
            messageText: this.title || String(produk[0]?.title ?? this._dokumen[0]?.title ?? 'Kartu')
        }]

        for (const it of this._items) {
            if (it.jenis === 'teks') {
                sections.push(textSection(it.text))
                continue
            }
            if (it.jenis === 'tabel') {
                const t = tabelRich(it.tabel, { hasHeaderRow: it.header })
                if (!t) continue
                // mode kartu nggak punya display_text → tabel lewat sections + submessage
                sections.push(t.section)
                submessages.push(t.submessage)
                continue
            }
            // Primitive lain (sumber/suggest/tip/metadata/kode/html) IKUT di mode kartu.
            // Owner 2026-12-14: "message builder waktu itu bisa product + table +
            // source + pill" — bentuk kartu (satu stanza, tanpa edit pass) memang
            // yang bikin kartu produk ke-render, jadi primitive lain ditempel di situ.
            const hasil = await this._itemSections(it)
            sections.push(...hasil.sections)
            if (hasil.submessages?.length) submessages.push(...hasil.submessages)
        }

        const mediaList = [
            ...this._produk
                .filter((i) => i._file)
                .map((i) => ({
                    id: i._file.id,
                    mediaDetailsMetadata: i._file.media,
                    highResMedia: i._file.media,
                    previewMedia: i._file.media
                })),
            // Dokumen: ikut bentuk payload lapangan (mediaDetailsMetadata ikut dikirim,
            // previewMedia = cover kalau ada).
            // upload dari primitive lain (mis. favicon addSource) — DEDUPE by id:
            // entri dobel bikin klien gagal resolve media (placeholder thumb ilang).
            ...this._uploads
                .filter((up) => !this._produk.some((i) => i._file?.id === up.id)
                    && !this._dokumen.some((i) => i._file?.id === up.id || i._cover?.id === up.id))
                .map((up) => ({
                    id: up.id,
                    mediaDetailsMetadata: up.mediaDetailsMetadata ?? up.media,
                    highResMedia: up.highResMedia ?? up.media,
                    previewMedia: up.previewMedia ?? up.media
                })),
            ...this._dokumen
                .filter((i) => i._file)
                .flatMap((i) => {
                    const entri = [{
                        id: i._file.id,
                        mediaDetailsMetadata: i._file.media,
                        highResMedia: i._file.media,
                        previewMedia: i._cover?.media ?? i._file.media
                    }]
                    if (i._cover) {
                        entri.push({
                            id: i._cover.id,
                            mediaDetailsMetadata: i._cover.media,
                            highResMedia: i._cover.media,
                            previewMedia: i._cover.media
                        })
                    }
                    return entri
                })
        ]

        return {
            messageContextInfo: {
                deviceListMetadata: {},
                deviceListMetadataVersion: 2,
                messageSecret: randomBytes(32),
                botMetadata: {
                    verificationMetadata: proofAcak(),
                    botResponseId: String(Date.now()),
                    ...(mediaList.length ? { unifiedResponseMutation: { mediaDetailsMetadataList: mediaList } } : {})
                }
            },
            botForwardedMessage: {
                message: {
                    richResponseMessage: {
                        messageType: 1,
                        submessages,
                        unifiedResponse: {
                            data: Buffer.from(JSON.stringify({
                                response_id: 'lain-' + Date.now().toString(36),
                                sections
                            })).toString('base64')
                        },
                        contextInfo: {
                            forwardingScore: 1,
                            isForwarded: true,
                            forwardedAiBotMessageInfo: { botJid: this.botJid },
                            forwardOrigin: 4
                        }
                    }
                }
            }
        }
    }

    /**
     * Kirim. SATU stanza untuk semua mode — KECUALI mode fullscreen, yang butuh
     * satu edit finalisasi (lihat komentar di bawah).
     */
    /**
     * @param {object} [opts] opsi `client.message.send`
     * @param {{autodl?: boolean}} [lanjutan] `autodl: true` (default) menandai
     *   semua MediaItem crypto dengan `asset_query_status: 'FETCHED'` supaya
     *   gambar langsung terunduh sendiri (thumbnail nggak nunggu di-tap).
     */
    async send(jid, opts = {}, { autodl = true } = {}) {
        this.autodl = autodl
        await this.prepare()
        const payload = await this.payload()
        // Auto-download TIDAK butuh edit pass: di device, media terunduh sendiri begitu
        // chat dibuka (TES W3). Edit pass pada pesan BERMEDIA malah bikin klien bilang
        // "doesn't support it".
        const hasil = await this.client.message.send(jid, payload, {
            additionalAttributes: { type: 'text' },
            ...opts
        })
        // Payload tetap yang dibalikin (dipakai tes & pemanggil buat bedah isi),
        // tapi `id`/`key` hasil kirim ditempel di atasnya: alur "kirim placeholder
        // lalu `sendEdit`" (terminal) butuh stanza id-nya.
        payload.id = hasil?.id ?? hasil?.key?.id
        payload.key = hasil?.key

        // FULLSCREEN butuh edit finalisasi. Tile `GenAIBotProgressStatusPrimitive`
        // ber-`is_in_progress: true` = "bot masih generating"; klien menahan isi bubble
        // sampai ada edit yang menutupnya (bukti device TES X4: bubble KOSONG).
        // Aman di sini karena konten fullscreen selalu tanpa media lampiran (HTML-nya
        // bawa gambar sendiri sebagai base64).
        const media = payload.messageContextInfo?.botMetadata?.unifiedResponseMutation?.mediaDetailsMetadataList
        if (this._screens.some((sc) => sc.fullscreen) && !media?.length && payload.id) {
            await this.sendEdit(jid, payload.id, { msg: payload }).catch((err) => {
                console.log(`[richforward] edit finalisasi fullscreen gagal: ${err?.message || err}`)
            })
        }
        return payload
    }

    /**
     * Susun payload tanpa kirim — dipakai `sendEdit()` dan pemanggil yang mau
     * merakit sendiri (mis. terminal yang kirim placeholder dulu lalu edit).
     */
    async build(jid, opts = {}) {
        void jid
        void opts
        await this.prepare()
        return this.payload()
    }

    /**
     * Edit pesan yang sudah terkirim (protocolMessage type 14).
     * HANYA buat konten teks/kode — media di editedMessage bikin klien bilang
     * "version of WhatsApp doesn't support it" (TES W3).
     */
    async sendEdit(jid, id, { msg, ...options } = {}) {
        if (!jid) throw new Error('JID is required')
        if (!id) throw new Error('Message id is required')
        const editedMessage = msg?.botForwardedMessage ? msg : await this.build(jid)
        return this.client.message.send(jid, {
            botForwardedMessage: {
                message: {
                    protocolMessage: {
                        key: { remoteJid: jid, fromMe: true, id },
                        type: 14,
                        editedMessage
                    }
                }
            }
        }, options)
    }
}


// ─────────────────────────────────────────────────────────────────────────────
// Kartu "playrich" (Muse/podcast) + dokumen + kartu generik + menu rich
// (dulu lib/function/playrich.js — digabung ke sini biar satu modul)
// ─────────────────────────────────────────────────────────────────────────────

/** Proof dari payload sumber (string base64, apa adanya). */
const PROOF = {
    version: 1,
    useCase: 1,
    signature: "TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC44LVZlcmlmaWNhdGlvblNpZ25hdHVyZS5NZXRhZGF0YSBh84VCMGDb0A==",
    certificateChain: ["TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC44LUNlcnRpZmljYXRlQ2hhaW4uTWV0YWRhdGH+0+qEOqOUS7aa4HTqlLyLgQoxFpwsaoNISNme8hLoLid/dEojKFfjgjYAt93z9EgjzZTJmggWNgkuN13XzchC56P1KYj07CtC2khUuzW/4f2EyJbb4mXFL/SS12RcSKtrPE0qb16jYjghI7JbuFBUjKYcL7e9MLQUoLae64I/LHAQMS0l9rYkxmvN31IWhKzBh6Yex6UVUnfvYHBhA+XR/9slL0GZD8tiypjoNg/8ymjQ1uk54I/uywINRH9b3emhLCcGsg+QIjB0Llt+j/tCZPRux7GHN889Z6G3cp4hGjlvZ35zPJz8/gfzXbMUBIJJQYRuv5zVvMsu/9UeRt6KLh/HI6j7jA0Kv/b1vWOvSVrYQ2y1OlucG8A1QxQhqYDGEp6kQBWHrrtDD7qVcVufX1lxHTa6TCQumm8KYfoktBDgdzhD/kNASYLSBv95RiBMNwhDEo097JfiNpc0ljW/v9eM8gDDSqPNLG3NiZpeXpWrTJ4f2iep2CZUgZOQkav3quc5o2Ipt3dGTeW4nE1ICTQTt9NlOkGMjcGNa1D12WKDTPp9L7hkbTR2Gy89g3auyis9hufsCPDFGJXCCZaw3WQIKYuiLomi2/mXW3OaG8icc1GnDvFpHmw4flaj1CEicQca2+S+dtpFrY/Ot/7RQBhFSf+4jvbZ7HQPcB2ks9Ydly9+yIK8oU6yBImZb4KHWP3YtwP+SryOD76MEYgfRcq3LJQsQsFh1zMZpdRIIAITnAS8XyKot2P29YCEydhceA3WJbIqoIVir5044MTCT0VUUjjohhYQSQojEne12jTuWYwT5uecrKb1Ki18TnZLUM089OiCnxds","TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC44LUNlcnRpZmljYXRlQ2hhaW4uTWV0YWRhdGHJxuw1RAWXh9krAb1md16gmHLgjP4ndVvQzc60Xe224NKDKssoHaochU6cP05scCbRYgctqAA67APzgBpxonqyco95rXIxGOvfsJkjP9auEj+9FYIAZ+qYwqRUdlBj6rxC43B8s3xL6vKGEHStPCc1HfyT464ufd92b3xAXTC4BVzQonOnXprjQBb+ZZunW84HeXg2I5RQvlJkGpi652E/9akRCrGyFAOyT0ZfHqji+49JkGZjTPaP5a/3n1aISBJTDjHqfH6lB2Aszrfvm9FxvwFj5TsP7WG7g20RdVO7OGJxSpsgn8tULHJ8opBOdEmt1jn0K3GASVs/TzMX3F6UdKmuDSGb90O/WQgQQTy7NXxiitQaDrwKO5s2EZzY79Xe0gYP8uF4O4FxWSbnFmAM4YxZnKeFMOF+GUvquvSNXZh++8q1f4UKGz50NAYmAhRsSY223n4K7B+fsn5HvYq/c68jdDFxeW7FJYgSKGCVZlSZC7VVwiOyH0Vc8wVgOq/mcHOy9BSFwW3AJloGchNldfNCEqp5NBuguC3ch9SkF0VdQJt+HniICYuz29dqMfTVf14A2ucTmipHhndkXRyIQ4l9nrKKMZkhZnG3greuJhuPUrAny4WIWfBpqVGGBN5lVzCeM/NWXgNBu+D1adnn5bvMWcF4+w2zUpmy3oFEH6YVXxCkO1M+ht8Clo8Acp0WhJEnqbPTR5LUarYP4sf5id7CywEZW70DPUmDF9yfs8as61/+KPkrFWqhuzbBARu7h5d4A4lLlT/nFj+KISNIbHSrVzmhSeIkYH6yOgpJggoGbgdMNGFSAEr1ZocJ4LHZjU3fIyCXVyItRECMAOpUVsm6jsWo0l+XbSTMvIz4tR6LknAJrbxunExD25AXPv5an147TZx3jFvEMt+LbGlXMR2R5/ooZO1HuMvs9+0TtdKeCz9XCxfOAJIyQxlL4/HTZ4hQGFTNazoKaBO7fNiD3VS3JmJJY2fE/vmal9tUvuf9fK4PALS77nB1+5VpDsNqNrdRvsImR7GJ5+n+XZq5ZHeW6S1Mbiq1/4Cd2N6YUHbDwxQr+NEdyIqnQDPmx1fUWzM1BdqvvinDllrieSf3gbw2Egwe7VIEuA=="]
}

/** messageSecret dari payload sumber. */
const SECRET = "Te3+qURngxgg83qrOBxhr2bxftpDBUJOP2S8MjGSz+g="

/** botJid yang tertulis di contextInfo payload sumber. */
const BOT_JID_MUSE = '1807055946647697@bot'


/** Susun daftar `section` richResponse dari baris teks (dipakai `kirimMuse`). */
function susunSections(teks = []) {
    return teks.filter(Boolean).map((t) => ({
        view_model: {
            __typename: 'GenAISingleLayoutViewModel',
            primitive: {
                __typename: 'GenAIMarkdownTextUXPrimitive',
                text: String(t)
            }
        }
    }))
}

/** Ringkas hasil upload jadi entri mediaDetailsMetadataList. */
function entriMedia(mediaId, up, mimetype) {
    const isi = {
        fileSha256: Buffer.from(up.fileSha256).toString('base64'),
        mediaKey: Buffer.from(up.mediaKey).toString('base64'),
        fileEncSha256: Buffer.from(up.fileEncSha256).toString('base64'),
        directPath: up.directPath,
        mediaKeyTimestamp: up.mediaKeyTimestamp ? Number(up.mediaKeyTimestamp) : Math.floor(Date.now() / 1000),
        mimetype
    }
    return { id: mediaId, highResMedia: isi, previewMedia: isi }
}

/**
 * Kirim kartu rich berisi audio.
 * @param {object} client
 * @param {string} jid
 * @param {object} opts { audio: Buffer, mimetype, judul, deskripsi, sections?, quoted? }
 */
export async function kirimMuse(client, jid, opts = {}) {
    const { audio, mimetype = 'audio/mpeg', judul = '', deskripsi = '', sections = null, quoted } = opts
    if (!audio?.length) throw new Error('audio kosong')

    const up = await client.message.upload(Buffer.from(audio), { type: 'audio', mimetype })
    const { createHash } = await import('node:crypto')
    const mediaId = createHash('sha256').update(Buffer.from(audio)).digest('hex')

    const daftarTeks = sections ?? [
        judul ? `Audio: ${judul}` : '',
        deskripsi || '',
        'Media in this message can be viewed in WhatsApp on a device that supports it.'
    ]

    const unified = {
        response_id: 'lain-' + Date.now().toString(36),
        sections: susunSections(daftarTeks),
        passthrough_payload: {
            __typename: 'iEnzCommandTestAuthJobFetch',
            envelope_schema_version: '1',
            jarvis_envelope: JSON.stringify({
                envelope_version: 1,
                file_metadata: { [mediaId]: { content_hash: mediaId } }
            })
        }
    }

    const isi = {
        messageContextInfo: {
            messageSecret: SECRET,
            botMetadata: {
                verificationMetadata: { proofs: [PROOF] },
                unifiedResponseMutation: {
                    mediaDetailsMetadataList: [entriMedia(mediaId, up, mimetype)]
                }
            },
            limitSharingV2: {
                sharingLimited: false,
                trigger: 1,
                limitSharingSettingTimestamp: Date.now(),
                initiatedByMe: true
            }
        },
        botForwardedMessage: {
            message: {
                richResponseMessage: {
                    messageType: 1,
                    unifiedResponse: { data: Buffer.from(JSON.stringify(unified)).toString('base64') },
                    contextInfo: {
                        forwardingScore: 2,
                        isForwarded: true,
                        forwardedAiBotMessageInfo: { botJid: BOT_JID_MUSE },
                        forwardOrigin: 5,
                        botMessageSharingInfo: { forwardScore: 2 }
                    }
                }
            }
        }
    }

    return client.message.send(jid, isi, quoted ? { quote: quoted } : {})
}


const escHtml = (s) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const formatUkuran = (size) => (size > 0
    ? (size >= 1024 * 1024
        ? `${(size / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.max(1, Math.round(size / 1024))} KB`)
    : '')

/** Tabel 2D → HTML table gelap (baris pertama = header). Semua sel di-escape. */
function htmlTabel(tabel) {
    const baris = (Array.isArray(tabel) ? tabel : []).filter((r) => Array.isArray(r) && r.length)
    if (!baris.length) return ''
    const [kepala, ...sisa] = baris
    return `<div class="tbl-wrap"><table class="tbl"><thead><tr>` +
        kepala.map((c) => `<th>${escHtml(c)}</th>`).join('') +
        `</tr></thead><tbody>` +
        sisa.map((r) => `<tr>` + r.map((c) => `<td>${escHtml(c)}</td>`).join('') + `</tr>`).join('') +
        `</tbody></table></div>`
}

/** Daftar sumber → kartu link HTML (url non-http aman jadi `#`). */
function htmlSumber(sumber) {
    const arr = (Array.isArray(sumber) ? sumber : []).filter(Boolean)
    if (!arr.length) return ''
    return `<div class="src-list">` + arr.map((s) => {
        const title = s.title ?? s.name ?? s.source_display_name ?? ''
        const sub = s.subtitle ?? s.sub ?? s.source_subtitle ?? ''
        const url = String(s.url ?? s.source_url ?? '')
        const aman = /^https?:\/\//i.test(url) ? escHtml(url) : '#'
        return `<a class="src" href="${aman}" target="_blank" rel="noopener">` +
            `<span class="src-ico">&#8599;</span>` +
            `<span class="src-txt">` +
            `<span class="src-title">${escHtml(title)}</span>` +
            (sub ? `<span class="src-sub">${escHtml(sub)}</span>` : '') +
            (url ? `<span class="src-url">${escHtml(url.replace(/^https?:\/\//i, ''))}</span>` : '') +
            `</span></a>`
    }).join('') + `</div>`
}

/** CSS tabel + daftar sumber yang dipakai bareng HTML inline & sheet. */
const GAYA_TABEL_SUMBER =
    `.tbl-wrap{margin-top:12px;overflow-x:auto;border:1px solid rgba(255,255,255,.08);border-radius:12px}` +
    `.tbl{width:100%;border-collapse:collapse;font-size:12px}` +
    `.tbl th{text-align:left;padding:8px 10px;background:rgba(255,255,255,.05);color:#e9edef;font-weight:700;white-space:nowrap}` +
    `.tbl td{padding:8px 10px;border-top:1px solid rgba(255,255,255,.07);color:#d1d7db;vertical-align:top}` +
    `.src-list{margin-top:12px;display:flex;flex-direction:column;gap:8px}` +
    `.src{display:flex;gap:10px;align-items:flex-start;text-decoration:none;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08)}` +
    `.src-ico{flex:0 0 auto;width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(0,168,132,.18);color:#25d366;font-size:12px;font-weight:700}` +
    `.src-txt{display:flex;flex-direction:column;gap:2px;min-width:0}` +
    `.src-title{font-size:13px;font-weight:700;color:#e9edef;word-break:break-word}` +
    `.src-sub{font-size:12px;color:#aebac1;word-break:break-word}` +
    `.src-url{font-size:11px;color:#25d366;word-break:break-all}`

/**
 * HTML "web content" untuk `kirimRichDokumen` — dirender LANGSUNG sebagai
 * section `GenAIaeacdsnwHtmlPrimitive` di pesan yang sama (bukan sheet
 * "See details" / embedded_screens). Cover di-embed sebagai data-URI.
 * Opsional `tabel` (2D, baris pertama header) + `sumber` [{title,subtitle,url}].
 */
export function buatHtmlDokumen({ judul = 'Audio', subjudul = '', cover = null, mimetype = '', size = 0, label = null, isi = '', tabel = null, sumber = null } = {}) {
    const coverUri = cover?.length && cover.length <= 120 * 1024
        ? `data:image/jpeg;base64,${Buffer.from(cover).toString('base64')}`
        : ''
    const ukuran = formatUkuran(size)
    const mime = String(mimetype || '').split(';')[0].trim() || 'audio'
    const badge = label || (mime.startsWith('audio/') ? 'Audio' : 'Dokumen')
    const footer = badge === 'Audio' ? 'Lain Iwakura Audio' : 'Lain Iwakura Dokumen'
    const tabelHtml = htmlTabel(tabel)
    const sumberHtml = htmlSumber(sumber)
    return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<style>` +
        `*{box-sizing:border-box;margin:0;padding:0}` +
        `body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#0b141a;color:#e9edef;padding:14px}` +
        `.card{background:linear-gradient(160deg,#111b21,#1f2c34);border:1px solid rgba(255,255,255,.08);border-radius:18px;overflow:hidden;box-shadow:0 8px 24px rgba(0,0,0,.35)}` +
        `.cover{display:block;width:100%;max-height:220px;object-fit:cover}` +
        `.body{padding:14px 16px 16px}` +
        `.title{font-size:17px;font-weight:700;line-height:1.3;word-break:break-word}` +
        `.sub{margin-top:6px;font-size:13px;line-height:1.45;color:#aebac1;word-break:break-word}` +
        `.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}` +
        `.pill{font-size:11px;font-weight:700;letter-spacing:.02em;padding:5px 10px;border-radius:999px;background:rgba(0,168,132,.16);color:#25d366;border:1px solid rgba(0,168,132,.35)}` +
        `.pill.gray{background:rgba(255,255,255,.06);color:#aebac1;border-color:rgba(255,255,255,.12)}` +
        `.doc{margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,.08);font-size:13px;line-height:1.55;color:#d1d7db;word-break:break-word}` +
        `.doc h3{margin:12px 0 6px;font-size:14px;color:#e9edef}` +
        `.doc p{margin:6px 0}` +
        `.doc ul{margin:6px 0 6px 18px}` +
        `.doc code{background:rgba(255,255,255,.07);padding:1px 5px;border-radius:5px;font-size:12px}` +
        GAYA_TABEL_SUMBER +
        `.foot{margin-top:14px;font-size:11px;color:#8696a0;display:flex;align-items:center;gap:6px}` +
        `.dot{width:7px;height:7px;border-radius:50%;background:#25d366;display:inline-block}` +
        `</style></head><body><div class="card">` +
        (coverUri ? `<img class="cover" src="${coverUri}" alt="cover">` : '') +
        `<div class="body">` +
        `<div class="title">${escHtml(judul)}</div>` +
        (subjudul ? `<div class="sub">${escHtml(subjudul)}</div>` : '') +
        `<div class="row"><span class="pill">${escHtml(badge)}</span>` +
        `<span class="pill gray">${escHtml(mime)}</span>` +
        (ukuran ? `<span class="pill gray">${escHtml(ukuran)}</span>` : '') +
        `</div>` +
        (isi ? `<div class="doc">${isi}</div>` : '') +
        tabelHtml +
        sumberHtml +
        `<div class="foot"><span class="dot"></span>${escHtml(footer)}</div>` +
        `</div></div></body></html>`
}

/**
 * HTML INTERAKTIF untuk sheet "See details" (`embedded_screens`). Lebih lengkap
 * dari `buatHtmlDokumen`: hero cover + badge, ringkasan, isi, tabel, daftar
 * sumber, tombol JS "Salin ringkasan" / "Buka sumber". Dipakai `kirimRichDokumen`
 * lewat opsi `sheet` (boleh multi-tab lewat `buatScreenTabs`).
 */
export function buatHtmlSheetDokumen({
    judul = 'Dokumen', subjudul = '', cover = null, mimetype = '', size = 0,
    label = null, ringkasan = '', isi = '', tabel = null, sumber = null
} = {}) {
    const coverUri = cover?.length && cover.length <= 120 * 1024
        ? `data:image/jpeg;base64,${Buffer.from(cover).toString('base64')}`
        : ''
    const ukuran = formatUkuran(size)
    const mime = String(mimetype || '').split(';')[0].trim() || 'dokumen'
    const badge = label || (mime.startsWith('audio/') ? 'Audio' : 'Dokumen')
    const footer = badge === 'Audio' ? 'Lain Iwakura Audio' : 'Lain Iwakura Dokumen'
    const tabelHtml = htmlTabel(tabel)
    const sumberHtml = htmlSumber(sumber)
    const arrSumber = (Array.isArray(sumber) ? sumber : []).filter(Boolean)
    const urlPertama = arrSumber.map((s) => String(s.url ?? s.source_url ?? ''))
        .find((u) => /^https?:\/\//i.test(u)) || ''
    const teksSalin = String(ringkasan || subjudul || judul).replace(/\s+/g, ' ').trim()
    return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<style>` +
        `*{box-sizing:border-box;margin:0;padding:0}` +
        `html,body{background:#0b141a;color:#e9edef}` +
        `body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:8px;min-height:100vh}` +
        `.wrap{max-width:640px;margin:0 auto}` +
        `.card{background:linear-gradient(165deg,#111b21,#1b2a33);border:1px solid rgba(255,255,255,.09);border-radius:20px;overflow:hidden;box-shadow:0 12px 32px rgba(0,0,0,.45)}` +
        `.hero{position:relative;height:150px;overflow:hidden;background:#111b21}` +
        `.hero img{width:100%;height:100%;object-fit:cover;display:block}` +
        `.hero-fade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,20,26,.05) 30%,rgba(11,20,26,.92) 100%)}` +
        `.hero-badge{position:absolute;left:12px;bottom:10px;display:flex;gap:6px;flex-wrap:wrap}` +
        `.body{padding:14px 14px 16px}` +
        `.title{font-size:18px;font-weight:800;line-height:1.25;word-break:break-word}` +
        `.sub{margin-top:6px;font-size:13px;line-height:1.45;color:#aebac1;word-break:break-word}` +
        `.row{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}` +
        `.pill{font-size:11px;font-weight:700;letter-spacing:.02em;padding:4px 10px;border-radius:999px;background:rgba(0,168,132,.18);color:#25d366;border:1px solid rgba(0,168,132,.4)}` +
        `.pill.gray{background:rgba(255,255,255,.07);color:#aebac1;border-color:rgba(255,255,255,.14)}` +
        `.sec{margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,.08)}` +
        `.sec-label{font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#8696a0;margin-bottom:6px}` +
        `.ringkas{font-size:13px;line-height:1.55;color:#d1d7db;word-break:break-word}` +
        `.doc{font-size:13px;line-height:1.55;color:#d1d7db;word-break:break-word}` +
        `.doc h3{margin:10px 0 6px;font-size:14px;color:#e9edef}` +
        `.doc p{margin:6px 0}` +
        `.doc ul{margin:6px 0 6px 18px}` +
        `.doc li{margin:3px 0}` +
        `.doc code{background:rgba(255,255,255,.07);padding:1px 5px;border-radius:5px;font-size:12px}` +
        GAYA_TABEL_SUMBER +
        `.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}` +
        `.btn{appearance:none;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.05);color:#e9edef;font-size:12px;font-weight:700;padding:9px 14px;border-radius:999px;text-decoration:none;cursor:pointer}` +
        `.btn.primary{background:rgba(0,168,132,.2);border-color:rgba(0,168,132,.5);color:#25d366}` +
        `.foot{margin-top:14px;font-size:11px;color:#8696a0;display:flex;align-items:center;gap:6px}` +
        `.dot{width:7px;height:7px;border-radius:50%;background:#25d366;display:inline-block}` +
        `</style></head><body><main class="wrap"><div class="card">` +
        (coverUri
            ? `<div class="hero"><img src="${coverUri}" alt="cover"><div class="hero-fade"></div>` +
                `<div class="hero-badge"><span class="pill">${escHtml(badge)}</span></div></div>`
            : '') +
        `<div class="body">` +
        `<div class="title">${escHtml(judul)}</div>` +
        (subjudul ? `<div class="sub">${escHtml(subjudul)}</div>` : '') +
        `<div class="row"><span class="pill">${escHtml(badge)}</span>` +
        `<span class="pill gray">${escHtml(mime)}</span>` +
        (ukuran ? `<span class="pill gray">${escHtml(ukuran)}</span>` : '') +
        `</div>` +
        (ringkasan ? `<div class="sec"><div class="sec-label">Ringkasan</div><div class="ringkas">${escHtml(ringkasan)}</div></div>` : '') +
        (isi ? `<div class="sec"><div class="sec-label">Isi</div><div class="doc">${isi}</div></div>` : '') +
        (tabelHtml ? `<div class="sec"><div class="sec-label">Tabel</div>${tabelHtml}</div>` : '') +
        (sumberHtml ? `<div class="sec"><div class="sec-label">Sumber</div>${sumberHtml}</div>` : '') +
        `<div class="actions">` +
        `<button class="btn primary" type="button" data-salin="${escHtml(teksSalin)}" onclick="salinIni(this)">Salin ringkasan</button>` +
        (urlPertama ? `<a class="btn" href="${escHtml(urlPertama)}" target="_blank" rel="noopener">Buka sumber</a>` : '') +
        `</div>` +
        `<div class="foot"><span class="dot"></span>${escHtml(footer)}</div>` +
        `</div></div></main>` +
        `<script>function salinIni(b){var t=b.getAttribute('data-salin')||'';try{if(navigator.clipboard)navigator.clipboard.writeText(t)}catch(e){}var o=b.textContent;b.textContent='Tersalin';setTimeout(function(){b.textContent=o},1500)}</script>` +
        `</body></html>`
}

/**
 * kirimRichDokumen — kartu "rich document" (audio dibungkus document + cover),
 * berdasarkan payload lapangan: sections memakai URL `jarvis-media://<id>` dan
 * `mediaDetailsMetadataList` menunjuk id yang sama. Ditambah section HTML
 * (`GenAIaeacdsnwHtmlPrimitive`) INLINE berisi web content judul/subjudul/cover
 * — tampil langsung di dalam pesan, tanpa addSheet/"See details".
 *
 * Beda dengan kirimMuse():
 *  - `unifiedResponse.data` di sini JSON polos (kirimMuse pakai base64)
 *  - media ditunjuk `jarvis-media://<sha256(path)>` + id sha256(url) (TES Y)
 *  - tidak memakai verificationMetadata/proofs; pakai supportPayload + botMetadata
 *  - `contextInfo.forwardOrigin: 4`, `forwardingScore: 1`
 *
 * Varian KOMPLEKS (opsional, semua default mati supaya pemanggil lama tetap 2
 * section `[file, HTML]` tanpa `embedded_screens`):
 *  - `thinking`  → tile `GenAIBotProgressStatusPrimitive` (stable)
 *  - `ringkasan` → markdown + submessage type 2
 *  - `divider`   → `GenAIDividerPrimitive` setelah kartu file
 *  - `sources`   → `GenAISearchResultPrimitive` + favicon upload `uploadRich`
 *  - `suggest`   → pill `GenAIFollowUpSuggestionPillPrimitive`
 *  - `sheet`     → `embedded_screens` (1 tab via `buatScreenHtml`, multi-tab via
 *                  `buatScreenTabs`), isi HTML interaktif `buatHtmlSheetDokumen`
 *
 * @param {object} client
 * @param {string} jid
 * @param {object} opts { audio, cover?, mimetype, judul, subjudul, fileName, quoted,
 *   thinking?, ringkasan?, divider?, sources?, suggest?, sheet?, tabel?, isiHtml?, html? }
 */
export async function kirimRichDokumen(client, jid, opts = {}) {
    const {
        audio = null, dokumen = null, file = null, cover = null,
        mimetype = null,
        judul = 'Audio', subjudul = '', fileName = null, html = null, isiHtml = '', quoted,
        // ── opsi varian KOMPLEKS (semua opsional; default = perilaku lama) ──
        thinking = false,      // true | string | { title, icon?, is_in_progress? }
        ringkasan = '',        // markdown ringkasan di atas kartu file
        divider = false,       // garis pemisah setelah kartu file
        sources = null,        // [{ title, subtitle, url, icon|favicon }] → GenAISearchResultPrimitive
        suggest = null,        // string[] → pill saran (HScroll/Single)
        sheet = null,          // { title, url?, trustedSources?, height?, html? } | { title, tabs:[{header, html}] }
        tabel = null,          // tabel 2D untuk HTML inline default
    } = opts
    const isiFile = audio ?? dokumen ?? file
    if (!isiFile?.length) throw new Error('file kosong')
    const namaFile = fileName || (audio ? 'audio.ogg' : 'dokumen.html')
    const mimeFile = mimetype || (audio ? 'audio/ogg; codecs=opus' : 'text/html')

    const nowSec = Math.floor(Date.now() / 1000)
    const toMeta = (o, fallbackMime) => ({
        fileSha256: Buffer.from(o.fileSha256).toString('base64'),
        mediaKey: Buffer.from(o.mediaKey).toString('base64'),
        fileEncSha256: Buffer.from(o.fileEncSha256).toString('base64'),
        directPath: o.directPath,
        mediaKeyTimestamp: Number(o.mediaKeyTimestamp) || nowSec,
        mimetype: o.mimetype || fallbackMime
    })

    // 1) upload file sebagai DOCUMENT (audio bisa diputar dari kartu; HTML bisa dibuka)
    const dUp = await client.message.upload(Buffer.from(isiFile), {
        type: 'document',
        mimetype: mimeFile,
        fileName: namaFile
    })
    // 2) upload cover (opsional)
    let iUp = null
    if (cover?.length) {
        iUp = await client.message.upload(Buffer.from(cover), { type: 'image', mimetype: 'image/jpeg' })
    }
    const dMeta = toMeta(dUp, mimeFile)
    const iMeta = iUp ? toMeta(iUp, 'image/jpeg') : null

    // 3) media: id = sha256(url) (TES Y: id literal → kotak hitam)
    const pathAudio = `sandbox://workspace/your_files/jarvis/${namaFile}`
    const pathCover = `sandbox://workspace/your_files/jarvis/cover-${Date.now()}.jpg`
    const urlAudio = `jarvis-media://${sha256hex(pathAudio)}`
    const urlCover = `jarvis-media://${sha256hex(pathCover)}`
    const daftar = [{
        id: sha256hex(urlAudio),
        mediaDetailsMetadata: dMeta,
        highResMedia: dMeta,
        previewMedia: iMeta ?? dMeta
    }]
    if (iMeta) {
        daftar.push({ id: sha256hex(urlCover), mediaDetailsMetadata: iMeta, highResMedia: iMeta, previewMedia: iMeta })
    }

    const sections = []
    const submessages = []

    // 3a) tile thinking/progress (primitive STABLE; cuma tampil kalau is_in_progress)
    if (thinking) {
        const t = typeof thinking === 'string' ? { title: thinking } : (thinking === true ? {} : thinking)
        sections.push(singleRich({
            __typename: 'GenAIBotProgressStatusPrimitive',
            title: String(t.title ?? t.text ?? 'Menyusun dokumen\u2026'),
            icon: t.icon ?? 'THINKING',
            is_in_progress: t.is_in_progress !== false
        }))
    }

    // 3b) ringkasan markdown (di atas kartu file)
    if (ringkasan) {
        sections.push(textSection(String(ringkasan)))
        submessages.push({ messageType: 2, messageText: String(ringkasan) })
    }

    // 3c) kartu file (GenAIFilePrimitive)
    sections.push({
        view_model: {
            __typename: 'GenAISingleLayoutViewModel',
            primitive: {
                __typename: 'GenAIFilePrimitive',
                url: urlAudio,
                title: judul,
                subtitle: subjudul,
                file_extension: ekstensiFile({ fileName: namaFile }, { mimetype: mimeFile, path: pathAudio }),
                file_length: isiFile.length,
                page_count: 0,
                ...(iMeta ? {
                    preview_image: {
                        url: urlCover,
                        width: 512,
                        height: 512,
                        file_length: cover.length
                    }
                } : {})
            }
        }
    })

    // 3d) divider horizontal
    if (divider) {
        sections.push(singleRich({
            type: 'HORIZONTAL_LINE',
            divider_type: 'HORIZONTAL_LINE',
            __typename: 'GenAIDividerPrimitive'
        }))
    }

    // 3e) kartu sumber (GenAISearchResultPrimitive) — favicon diupload lewat
    //     uploadRich dan didaftarkan ke mediaDetailsMetadataList (dedupe id).
    if (Array.isArray(sources) && sources.length) {
        const cacheIkon = new Map()
        const sumberRich = []
        for (const s of sources) {
            if (!s) continue
            const o = Array.isArray(s)
                ? { icon: s[0], url: s[1], title: s[2], subtitle: s[3] }
                : s
            let favUrl = null
            const ikon = o.icon ?? o.favicon
            if (ikon) {
                if (typeof ikon === 'string' && (/^https?:\/\//i.test(ikon) || /^jarvis-media:\/\//i.test(ikon))) {
                    favUrl = ikon
                } else {
                    try {
                        const buf = Buffer.isBuffer(ikon) ? ikon : await ambilBuffer(ikon)
                        const kunci = sha256hex(buf)
                        if (!cacheIkon.has(kunci)) {
                            const up = await uploadRich(client, buf, {
                                jenis: 'image',
                                mimetype: 'image/jpeg',
                                sandboxPath: `sandbox://workspace/your_files/jarvis/favicon-${kunci.slice(0, 12)}.jpg`
                            })
                            if (!daftar.some((m) => m.id === up.id)) {
                                daftar.push({
                                    id: up.id,
                                    mediaDetailsMetadata: up.media,
                                    highResMedia: up.media,
                                    previewMedia: up.media
                                })
                            }
                            cacheIkon.set(kunci, up.url)
                        }
                        favUrl = cacheIkon.get(kunci)
                    } catch {
                        favUrl = null
                    }
                }
            }
            sumberRich.push({
                source_type: 'THIRD_PARTY',
                source_display_name: String(o.title ?? o.source_display_name ?? ''),
                source_subtitle: String(o.subtitle ?? o.source_subtitle ?? o.snippet ?? ''),
                source_url: String(o.url ?? o.source_url ?? ''),
                ...(favUrl ? {
                    favicon: { url: favUrl, mime_type: 'image/jpeg', width: 16, height: 16 }
                } : {})
            })
        }
        if (sumberRich.length) {
            sections.push(singleRich({
                sources: sumberRich,
                __typename: 'GenAISearchResultPrimitive'
            }))
        }
    }

    // 3f) web content/HTML INLINE (bukan addSheet / embedded_screens):
    //     dirender langsung di dalam pesan yang sama.
    sections.push({
        view_model: {
            __typename: 'GenAISingleLayoutViewModel',
            primitive: {
                __typename: 'GenAIaeacdsnwHtmlPrimitive',
                payload: html || buatHtmlDokumen({
                    judul, subjudul, cover, mimetype: mimeFile, size: isiFile.length, isi: isiHtml,
                    tabel, sumber: sources
                }),
                trusted_sources: ['lain-iwakura.dev']
            }
        }
    })

    // 3g) pill saran (GenAIFollowUpSuggestionPillPrimitive)
    if (Array.isArray(suggest) && suggest.length) {
        const pills = suggest
            .map((s) => ({
                prompt_text: String(typeof s === 'string' ? s : (s?.text ?? s?.prompt ?? '')).trim(),
                prompt_type: 'SUGGESTED_PROMPT',
                __typename: 'GenAIFollowUpSuggestionPillPrimitive'
            }))
            .filter((p) => p.prompt_text)
        if (pills.length) {
            const layout = pills.length === 1 ? 'Single' : 'HScroll'
            sections.push(layoutRich(layout, layout === 'Single' ? pills[0] : pills, {
                __typename: 'GenAIUnifiedResponseSection'
            }))
        }
    }

    // 3h) sheet HTML interaktif (embedded_screens) — half-sheet "See details",
    //     TANPA flag fullscreen jadi tidak perlu tile/botJid khusus.
    const embeddedScreens = []
    if (sheet) {
        const tabs = Array.isArray(sheet.tabs) && sheet.tabs.length
            ? sheet.tabs
                .filter((t) => t && (t.html || t.payload))
                .map((t, i) => ({
                    tabHeader: t.tabHeader ?? t.header ?? t.title ?? `Tab ${i + 1}`,
                    html: t.html ?? t.payload
                }))
            : [{ tabHeader: sheet.tabHeader || 'Details', html: sheet.html || html || '' }]
        if (tabs.length) {
            const opsiLayar = {
                title: sheet.title || judul,
                url: sheet.url || 'https://lain-iwakura.dev',
                trustedSources: sheet.trustedSources || ['lain-iwakura.dev'],
                height: sheet.height
            }
            embeddedScreens.push(tabs.length === 1
                ? buatScreenHtml(tabs[0].html, { ...opsiLayar, tabHeader: tabs[0].tabHeader })
                : buatScreenTabs(tabs, opsiLayar))
        }
    }

    const payloadJson = {
        response_id: 'lain-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
        sections,
        ...(embeddedScreens.length ? { embedded_screens: embeddedScreens } : {})
    }

    const isi = {
        botForwardedMessage: {
            message: {
                richResponseMessage: {
                    submessages,
                    messageType: 1,
                    unifiedResponse: { data: Buffer.from(JSON.stringify(payloadJson), 'utf8') },
                    contextInfo: {
                        mentionedJid: [],
                        groupMentions: [],
                        statusAttributions: [],
                        experienceIds: [],
                        sourceExperienceIds: [],
                        forwardingScore: 1,
                        isForwarded: true,
                        forwardedAiBotMessageInfo: { botJid: '718584497008509@bot' },
                        forwardOrigin: 4
                    }
                }
            }
        },
        messageContextInfo: {
            deviceListMetadata: {},
            deviceListMetadataVersion: 2,
            botMetadata: {
                // PENTING: tanpa `verificationMetadata`, media di kartu ini TIDAK
                // dianggap terverifikasi oleh WA → thumbnail tidak dirender.
                // `kirimMuse` (playrich) punya proof ini dan thumb-nya jalan; versi
                // kartu menu sebelumnya tidak punya → thumb mati. Disamakan di sini.
                verificationMetadata: { proofs: [PROOF] },
                botResponseId: String(Date.now()),
                unifiedResponseMutation: { mediaDetailsMetadataList: daftar }
            },
            supportPayload: JSON.stringify({
                version: 1,
                is_ai_message: true,
                should_show_system_message: true,
                ticket_id: String(Date.now())
            })
        }
    }

    return client.message.send(jid, isi, {
        additionalAttributes: { type: 'text' },
        ...(quoted ? { quote: quoted } : {})
    })
}

export default RichForward