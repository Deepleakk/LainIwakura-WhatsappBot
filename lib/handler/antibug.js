/**
 * antibug.js — proteksi bot dari pesan "bug" / crash payload.
 *
 * DETEKSI = ANCHOR GUARD SAJA (port RennZSync/plugins → lib/core/anchorguard.js,
 * aslinya @rexxhayanasi/elaina-anchorguard) — ukuran/STRUKTUR pesan, bukan pola
 * teks per-fitur. Bug WA yg beredar (blankNew, buldozer5Gb, CardCorousel, crashpush,
 * Ctrl, delayinvis, frezeui, locablank, Uipayload) semuanya nge-relay payload dg
 * struktur nggak wajar — itu ke-deteksi semua lewat limit structural:
 *
 *   teks 65536 · caption 32768 · newline 20000 · deret invisible 500 ·
 *   deret combining 100 · mentionedJid 1500 · groupMentions 200 · buttons 100 ·
 *   sections 100 · rows 300 · cards 60 · depth 12 · node 20000 ·
 *   paramsJson 262144 / JSON invalid · ukuran proto encode 3MB · circular
 *
 * ❌ LAPISAN POLA CUSTOM LAMA SUDAH DIHAPUS (permintaan owner: "pake anchorguard aja
 *    jgn punya kita") — itu yg bikin SALAH TEMBAK: product message katalog panjang
 *    (15rb-65rb char, banyak line, huruf beda-beda) ke-deteksi cuma gara-gara limit
 *    teks 15000 padahal pesannya sah.
 *
 * AKSI: deteksi → HAPUS UNTUK SAYA (app-state `client.chat.deleteMessageForMe`)
 *   • TANPA revoke / hapus-untuk-semua (permintaan owner: "jgn pake revoke tapi
 *     pakenya hapus untuk saya aja") → chat lain ga dapat notifikasi "pesan dihapus",
 *     bot juga ga butuh admin, jalan di grup maupun private.
 *   • Tiap kejadian di-log `[antibug]` dgn TYPE PESAN, jid, id, sender, alasan.
 *   • Pesannya juga GA DIPROSES sama sekali (dispatch langsung return) — handler/
 *     command/media ga sempet nyentuh payload.
 *   ❌ BUKAN dmsg: dmsg cuma ngeganti isi pesan, bubble-nya masih ke-render.
 *
 * ON/OFF: config.json → ConfigBot.Settings.Antibug (true/false). Default ON.
 * Command: .antibug (owner). Guard KELUAR: .antibug outgoing on|off (socket.js).
 */
import { getConfig } from './session-config.js'
import { getOwnerNumbers, getOwnerLidSet, getPairingNumber } from './owner-store.js'
import { blokirDariMsg } from './blokir.js'
import { cleanId } from './lid-cache.js'

// cooldown notif ke owner (dideklarasi di atas biar bisa di-reset dari tes)
const kabarAt = new Map()
const notifAt = new Map()

const MB = 1024 * 1024

import { proto } from 'zapo-js'
import { logError } from "./log.js"

/** config.json → ConfigBot.Settings.Antibug (default ON) */
export function isAntibugOn() {
    const cfg = getConfig() ?? {}
    const v = cfg?.ConfigBot?.Settings?.Antibug ?? cfg?.ConfigBot?.Antibug ?? cfg?.antibug
    return v === undefined ? true : !!v
}

/**
 * Setting antibug dari config.json (ngikutin pola attachAntiBug.js milik RennZSync):
 *   ConfigBot.Settings.Antibug          → on/off
 *   ConfigBot.Settings.AntibugOutgoing  → guard pesan KELUAR (default OFF)
 *   ConfigBot.Settings.AntibugNotify    → kabarin owner tiap ada bug (default true)
 *   ConfigBot.Settings.BlockOnBug       → block pengirim bug (default OFF)
 * (ConfigBot.Settings.AntibugDelete ['auto'|'everyone'|'me'] sudah TIDAK dipakai —
 *  revoke dihapus, aksinya selalu hapus-untuk-saya.)
 */
/** reset cooldown notif (kepake di tes biar ga ketahan 30 detik) */
export function resetAntibugNotifCooldown() {
    kabarAt.clear()
    notifAt.clear()
}

export function antibugConfig() {
    const S = (getConfig() ?? {})?.ConfigBot?.Settings ?? {}
    return {
        on: isAntibugOn(),
        // hapus-untuk-saya SAJA — revoke/hapus-untuk-semua DIHAPUS (permintaan owner).
        // ConfigBot.Settings.AntibugDelete ('auto'|'everyone'|'me') sudah TIDAK dipakai.
        deleteMode: 'me',
        outgoing: S.AntibugOutgoing === true,   // guard pesan keluar (default OFF)
        notify: S.AntibugNotify === undefined ? true : !!S.AntibugNotify,
        block: (S.BlockOnBug ?? S.AntibugBlock) === true   // blockOnBug (default OFF)
    }
}

/**
 * Hitung karakter ga keliatan di awal string (cap 4000 code point biar cepet).
 * tag = karakter TAG (U+E0000-E007F) — dipake taktik "tagsw" biar invisible.
 */
export function invisibleStats(str) {
    const s = String(str).slice(0, 4000)
    let inv = 0, tag = 0, n = 0
    for (const ch of s) {
        n++
        const c = ch.codePointAt(0)
        if (c >= 0xE0000 && c <= 0xE007F) { tag++; continue }
        if (c <= 0x1f || c === 0x7f || c === 0xad || c === 0x61c || c === 0x180e
            || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e)
            || (c >= 0x2060 && c <= 0x2064) || (c >= 0x2066 && c <= 0x206f)
            || (c >= 0xfe00 && c <= 0xfe0f) || c === 0xfeff
            || (c >= 0xe0100 && c <= 0xe01ef)) { inv++ }
    }
    return { inv, tag, n }
}

/* ═══════════════════════════════════════════════════════════════════════
 * LAPISAN 2 — ANCHOR GUARD (deteksi STRUKTURAL)
 * Port dari @rennzsync/baileys → lib/Utils/anchor-guard.js (MIT),
 * aslinya dari @rexxhayanasi/elaina-anchorguard.
 * Bedanya sama lapisan 1 di atas: di sini TIDAK nyocokin pola payload tertentu,
 * tapi ngukur BAHAYA STRUKTUR pesannya: jumlah node, kedalaman nesting,
 * struktur melingkar (circular), panjang deret karakter invisible/combining,
 * jumlah baris baru, section/row/kartu/tombol, validitas buttonParamsJson,
 * dan UKURAN SETELAH DI-ENCODE PROTO (ini yg nangkep payload yg di JS keliatan
 * kecil tapi pas di-encode jadi raksasa → bikin WA force-close).
 * ═══════════════════════════════════════════════════════════════════════ */
export const ANCHOR_LIMITS = {
    maxText: 65536,            // 1 field teks/caption
    maxCaption: 32768,
    maxMentions: 1500,         // mentionedJid
    maxGroupMentions: 200,
    maxButtons: 100,           // tombol nativeFlow
    maxSections: 100,          // list sections
    maxRows: 300,              // total rows
    maxCards: 60,              // carousel cards
    maxDepth: 12,              // kedalaman nesting object
    maxNodes: 20000,           // total node yg dikunjungi
    maxBytes: 3 * MB,          // ukuran hasil proto.Message.encode (3 MB)
    maxParamsJson: 262144,     // panjang 1 buttonParamsJson/paramsJson
    maxInvisibleRun: 500,      // deret karakter invisible
    maxCombiningRun: 100,      // deret karakter combining (bug "ꦾ".repeat)
    maxNewlines: 20000         // jumlah \n
}

const INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u206a-\u206f\ufeff\ufff9-\ufffb]/
// SEMUA mark Unicode (Mn/Mc/Me) — superset class hand-picked upstream.
// Upstream MELESETIN U+A9BE 'ꦾ' (Javanese pamaaet) — persis karakter payload
// blankNew "ꦾ".repeat(50000) yg jadi kasus utama! \p{M} aman dari FP:
// pesan normal (huruf beda-beda) ga pernah punya deret ≥100 mark.
const COMBINING_RE = /\p{M}/u
const ANCHOR_WRAPPERS = [
    'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
    'documentWithCaptionMessage', 'editedMessage', 'deviceSentMessage', 'botInvokeMessage'
]

function runPanjang(text, re) {
    let run = 0, best = 0
    for (const ch of text) {
        if (re.test(ch)) { run++; if (run > best) best = run } else run = 0
    }
    return best
}

function hitungChar(text, ch) {
    let n = 0
    for (let i = 0; i < text.length; i++) if (text[i] === ch) n++
    return n
}

/**
 * Daun opak: buffer media (jpegThumbnail, mediaKey, fileSha256, dll) & typed-array.
 * Struktur byte BUKAN payload bug — foto thumb 20KB = 20rb "node" palsu kalau
 * dijelajah (port upstream salah di sini; jangan sampai foto ke-flag).
 */
const daunOpak = (v) => (typeof Buffer !== 'undefined' && Buffer.isBuffer(v))
    || ArrayBuffer.isView(v) || v instanceof ArrayBuffer

function bukaWrapper(message) {
    let cur = message, depth = 0
    while (cur && typeof cur === 'object' && depth < 64) {
        const w = ANCHOR_WRAPPERS.find((x) => cur[x]?.message)
        if (!w) break
        cur = cur[w].message
        depth++
    }
    return { content: cur, wrapDepth: depth }
}

/**
 * Deteksi struktural — dilaporkan sebagai sinyal KUAT.
 * @returns {{flag:boolean, reasons:string[]}}
 */
export function detectStruktur(message, options = {}) {
    const L = { ...ANCHOR_LIMITS, ...(options.limits ?? {}) }
    const reasons = []
    if (!message || typeof message !== 'object') return { flag: false, reasons }

    const { content, wrapDepth } = bukaWrapper(message)
    if (wrapDepth >= 6) reasons.push(`wrapper nesting ${wrapDepth}`)

    let nodes = 0
    const seen = new WeakSet()
    const walkStruktur = (value, depth) => {
        if (reasons.length > 40) return
        nodes++
        if (nodes > L.maxNodes) { reasons.push(`node count > ${L.maxNodes}`); return }
        if (depth > L.maxDepth) { reasons.push(`structure depth > ${L.maxDepth}`); return }
        if (typeof value === 'string') {
            if (value.length > L.maxText) reasons.push(`string length ${value.length} > ${L.maxText}`)
            if (hitungChar(value, '\n') > L.maxNewlines) reasons.push('excessive newlines')
            const inv = runPanjang(value, INVISIBLE_RE)
            if (inv > L.maxInvisibleRun) reasons.push(`invisible-char run ${inv}`)
            const comb = runPanjang(value, COMBINING_RE)
            if (comb > L.maxCombiningRun) reasons.push(`combining-char run ${comb}`)
            return
        }
        // buffer media (jpegThumbnail/mediaKey/fileSha256/dll) BUKAN struktur —
        // jangan dijelajah: foto thumb 20KB = 20rb "node" palsu → ke-flag bug.
        if (daunOpak(value)) return
        if (Array.isArray(value)) { for (const it of value) walkStruktur(it, depth + 1); return }
        if (value && typeof value === 'object') {
            if (seen.has(value)) { reasons.push('circular structure'); return }
            seen.add(value)
            for (const k of Object.keys(value)) walkStruktur(value[k], depth + 1)
        }
    }
    walkStruktur(content, 0)

    // CATATAN: upstream (anchor-guard.js) rekursi tanpa batas di sini → stack
    // overflow kalau ada struktur circular. Di sini dikasih depth + seen.
    const collectCtx = (node, depth = 0, seen = new WeakSet()) => {
        if (!node || typeof node !== 'object' || daunOpak(node) || depth > 32 || seen.has(node)) return
        seen.add(node)
        for (const k of Object.keys(node)) {
            const child = node[k]
            if (k === 'contextInfo' && child && typeof child === 'object') {
                if (Array.isArray(child.mentionedJid) && child.mentionedJid.length > L.maxMentions)
                    reasons.push(`mentionedJid ${child.mentionedJid.length} > ${L.maxMentions}`)
                if (Array.isArray(child.groupMentions) && child.groupMentions.length > L.maxGroupMentions)
                    reasons.push(`groupMentions ${child.groupMentions.length} > ${L.maxGroupMentions}`)
            }
            if (child && typeof child === 'object') collectCtx(child, depth + 1, seen)
        }
    }
    collectCtx(content)

    const cekInteractiveNode = (n) => {
        if (!n || typeof n !== 'object') return
        const nativeFlow = n.nativeFlowMessage ?? n.interactiveMessage?.nativeFlowMessage
        if (nativeFlow?.buttons) {
            if (nativeFlow.buttons.length > L.maxButtons)
                reasons.push(`nativeFlow buttons ${nativeFlow.buttons.length} > ${L.maxButtons}`)
            for (const b of nativeFlow.buttons) {
                const params = b?.buttonParamsJson
                if (typeof params === 'string') {
                    if (params.length > L.maxParamsJson) reasons.push(`buttonParamsJson length ${params.length}`)
                    else if (params.length) {
                        try { JSON.parse(params) } catch { reasons.push('buttonParamsJson invalid') }
                    }
                }
            }
        }
        const list = n.listMessage ?? n.interactiveMessage?.carouselMessage ?? n.carouselMessage
        if (Array.isArray(list?.sections) && list.sections.length > L.maxSections)
            reasons.push(`list sections ${list.sections.length} > ${L.maxSections}`)
        if (Array.isArray(list?.sections)) {
            let rows = 0
            for (const sec of list.sections) rows += Array.isArray(sec?.rows) ? sec.rows.length : 0
            if (rows > L.maxRows) reasons.push(`list rows ${rows} > ${L.maxRows}`)
        }
        const cards = n.cards ?? n.interactiveMessage?.carouselMessage?.cards ?? n.carouselMessage?.cards
        if (Array.isArray(cards) && cards.length > L.maxCards)
            reasons.push(`carousel cards ${cards.length} > ${L.maxCards}`)
    }
    const inspectInteractive = (node, depth = 0, seen = new WeakSet()) => {
        if (!node || typeof node !== 'object' || daunOpak(node) || depth > 32 || seen.has(node)) return
        seen.add(node)
        cekInteractiveNode(node)
        for (const key of Object.keys(node)) {
            const child = node[key]
            if (child && typeof child === 'object') inspectInteractive(child, depth + 1, seen)
        }
    }
    inspectInteractive(content)

    if (typeof options.byteLength === 'number' && options.byteLength > L.maxBytes)
        reasons.push(`encoded size ${options.byteLength} > ${L.maxBytes}`)

    // UKURAN ASLI setelah proto encode — ini sinyal paling kuat (payload "kecil"
    // di JS bisa jadi raksasa di wire). Cuma dijalanin kalau memang ada indikasi
    // payload gede, biar pesan normal ga kena biaya encode tiap saat.
    const p = options.proto ?? proto
    const indikasiGede = nodes > 500 || reasons.length > 0
        || (() => { let big = false; const cek = (v) => { if (big) return; if (typeof v === 'string') { if (v.length > 4000) big = true } else if (Array.isArray(v)) v.forEach(cek); else if (v && typeof v === 'object') Object.values(v).forEach(cek) }; cek(content); return big })()
    if (p?.Message && indikasiGede) {
        try {
            const enc = p.Message.encode(message).finish()
            if (enc.length > L.maxBytes) reasons.push(`encoded size ${enc.length} > ${L.maxBytes}`)
        } catch (err) {
            reasons.push(`proto encode failed: ${err.message}`)
        }
    }

    const uniq = [...new Set(reasons)]
    return { flag: uniq.length > 0, reasons: uniq }
}

/**
 * Guard OUTGOING: dipakai socket.js di wrapper client.message.send supaya BOT
 * ga pernah ngirim payload yg bisa bikin client WA orang lain force-close
 * (misal .eval / .menu ngirim teks repeat raksasa). Return daftar alasan kalau
 * harus DIBLOK, atau null kalau aman.
 * @returns {string[]|null}
 */
export function cakBugKeluar(content) {
    if (!content || typeof content !== 'object' || Array.isArray(content) || Buffer.isBuffer(content)) return null
    try {
        // deteksi = AnchorGuard struktural (sama kayak pesan masuk). Catatan:
        // deret karakter identik 60rb ketangkep lewat combining/invisible-run;
        // teks > 65536 ketangkep lewat maxText.
        const d = detectBug({ message: content })
        return d.bug ? d.reasons : null
    } catch { return null }
}

/**
 * Nama tipe pesan buat LOG — key konten utamanya setelah unwrap wrapper
 * (viewOnce/ephemeral/dll), mis. `productMessage`, `imageMessage`, `conversation`.
 * @returns {string|null}
 */
export function jenisPesan(message) {
    if (!message || typeof message !== 'object') return null
    const { content, wrapDepth } = bukaWrapper(message)
    const key = Object.keys(content ?? {}).find((k) => !k.startsWith('$'))
    if (!key) return wrapDepth > 0 ? `wrapper x${wrapDepth}` : null
    return wrapDepth > 0 ? `${key} (dibungkus)` : key
}

/**
 * DETEKSI = ANCHOR GUARD SAJA (port lib/core/anchorguard.js) — lapisan pola custom
 * lama TIDAK dipakai lagi: gampang salah nembak pesan sah (product message katalog
 * panjang, dll). Cuma ukuran/struktur payload yg jadi patokan.
 * @returns {{bug:boolean, kuat:string[], lemah:string[], reasons:string[], type:string|null}}
 */
export function detectBug(msg) {
    const m = msg?.message
    const type = (m && typeof m === 'object') ? jenisPesan(m) : null
    if (!m || typeof m !== 'object') return { bug: false, kuat: [], lemah: [], reasons: [], type }
    let st = null
    try {
        st = detectStruktur(m, { proto: msg?.proto })
    } catch {
        // detektor struktural gagal → jangan pernah blok (jangan false-positive)
        return { bug: false, kuat: [], lemah: [], reasons: [], type }
    }
    const kuat = st.reasons.map((r) => `anchor: ${r}`)
    return { bug: st.flag, kuat, lemah: [], reasons: kuat, type }
}

/**
 * HAPUS BENERAN: revoke / hapus-untuk-semua (BUKAN dmsg — dmsg cuma ngeganti isi,
 * bubble-nya masih ke-render). Key-nya ngikutin commands/group/delete.js: pesan orang
 * lain WAJIB pake participant (author). Grup & private chat.
 * @returns {null | {reasons:string[], deleted:boolean}}
 */
export async function handleAntibug(msg) {
    if (!msg?.from) return null
    if (msg.key?.fromMe === true) return null       // pesan bot sendiri
    if (!isAntibugOn()) return null

    const { bug, reasons, type } = detectBug(msg)
    if (!bug) return null

    const id = String(msg.key?.id ?? '')
    const fromMe = msg.key?.fromMe === true
    const isGroup = /@g\.us$/i.test(String(msg.from))
    const acfg = antibugConfig()

    // LOG — type pesan + detail lain biar gampang diagnosa (ala [spr-diag])
    logError('[antibug]', JSON.stringify({
        jid: msg.from, id, type, isGroup, fromMe,
        sender: msg.senderLid || msg.sender || msg.senderBare || '',
        push: msg.pushName || '',
        aksi: 'hapus-untuk-saya',
        alasan: reasons
    }))

    // kabarin owner tiap ada bug (cooldown 30 detik per chat, kayak attachAntiBug.js)
    if (acfg.notify) await kabarinOwner(msg, reasons, isGroup, type)

    // blockOnBug (opsional, default OFF): BLOKIR pengirimnya (IQ blocklist WA).
    // Owner & bot sendiri ga pernah diblokir.
    let diblokir = null
    if (acfg.block && !msg.isOwner) {
        const lid = cleanId(msg.senderLid || msg.senderBare || msg.sender || '')
        if (!lid || !getOwnerLidSet().has(lid)) {
            diblokir = await blokirDariMsg(msg, { on: true, groupJid: isGroup ? msg.from : null }).catch((err) => {
                logError('[antibug] blokir pengirim GAGAL:', err?.message ?? err)
                return null
            })
        }
    }

    // HAPUS UNTUK SAYA (app-state mutation) — TANPA revoke / hapus-untuk-semua.
    const bisaDfm = typeof msg.client?.chat?.deleteMessageForMe === 'function'
    const hapusUntukSaya = bisaDfm ? await hapusUntukSayaFn(msg, id, isGroup) : false
    if (!hapusUntukSaya) await laporOwner(msg, isGroup, type)

    return { reasons, hapusUntukSaya, diblokir, isGroup, type }
}

/** hapus untuk SAYA (app-state mutation) — ga butuh admin. @returns {Promise<boolean>} */
async function hapusUntukSayaFn(msg, id, isGroup) {
    if (!id || typeof msg.client?.chat?.deleteMessageForMe !== 'function') return false
    try {
        const key = { chatJid: msg.from, id, fromMe: false }
        if (isGroup) key.participantJid = msg.key?.participant ?? msg.sender ?? undefined
        const ts = Number(msg.messageTimestamp) || undefined
        await msg.client.chat.deleteMessageForMe(key, {
            deleteMedia: true,
            ...(ts ? { messageTimestampMs: ts * 1000 } : {})
        })
        logError('[antibug] hapus-untuk-saya ✓', JSON.stringify(key))
        return true
    } catch (err) {
        logError('[antibug] hapus-untuk-saya GAGAL:', err?.message ?? err)
        return false
    }
}

/** kabarin owner tiap ada bug ke-detect (cooldown 30 detik per chat) */
async function kabarinOwner(msg, reasons, isGroup, type) {
    const key = String(msg.from)
    const now = Date.now()
    if ((kabarAt.get(key) ?? 0) > now - 30_000) return
    kabarAt.set(key, now)
    const owner = getPairingNumber() || getOwnerNumbers()[0]
    if (!owner) return
    try {
        await msg.client.message.send(`${owner}@s.whatsapp.net`, {
            conversation: `🛡️ *ANTIBUG* — pesan bug *(${type ?? '?'})* ${isGroup ? `di *${msg.from}*` : `di private chat`}\n` +
                  `Alasan: ${reasons.slice(0, 5).join(' · ')}${reasons.length > 5 ? ` +${reasons.length - 5} lagi` : ''}\n` +
                  `Aksi: hapus-untuk-saya (tanpa revoke)`
        })
    } catch (err) {
        logError('[antibug] kabarin owner gagal', err?.message ?? err)
    }
}

/** lapor owner (sekali per 5 menit per chat) kalau hapus-untuk-saya gagal */
async function laporOwner(msg, isGroup, type) {
    const key = String(msg.from)
    const now = Date.now()
    if ((notifAt.get(key) ?? 0) > now - 5 * 60 * 1000) return
    notifAt.set(key, now)
    const owner = getPairingNumber() || getOwnerNumbers()[0]
    if (!owner) return
    try {
        await msg.client.message.send(`${owner}@s.whatsapp.net`, {
            conversation: isGroup
                ? `⚠️ *ANTIBUG* — ada pesan bug *(${type ?? '?'})* di *${msg.from}* tapi hapus-untuk-saya GAGAL. Pesannya tetep GA diproses.`
                : `⚠️ *ANTIBUG* — pesan bug *(${type ?? '?'})* masuk di *${msg.from}*; hapus-untuk-saya GAGAL. Pesannya tetep GA diproses.`
        })
    } catch (err) {
        logError('[antibug] lapor owner gagal', err?.message ?? err)
    }
}
