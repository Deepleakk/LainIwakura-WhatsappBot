import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

/**
 * RCS — reaksi stiker (messageAssociation type 11)
 * Satu file: command + storage (database/rcs.json, dibuat otomatis)
 *
 *   addrcs [slot]          reply stiker → simpan
 *   rcs <slot>             reply pesan → 1× react
 *   rcs <slot> || <n>      spam n kali (contoh: rcs 1 || 10)
 *   rcs1 || 5              alias + spam
 *   delrcs <slot>
 *   listrcs
 */

const __dirname = dirname(fileURLToPath(import.meta.url))
const RCS_PATH = resolve(__dirname, '../../database/rcs.json')

const RCS_ALIAS_MAX = 999
const DEFAULTS = { maxSlots: 999, maxRepeat: 99999, delayMs: 250 }

const BYTES = ['mediaKey', 'fileSha256', 'fileEncSha256']
const KEEP = [
    'url',
    'directPath',
    'mimetype',
    'height',
    'width',
    'fileLength',
    'mediaKeyTimestamp',
    'isAnimated',
    'isLottie',
    'isAvatar',
    'isAiSticker',
    ...BYTES
]

/* ── storage ── */
function loadDb() {
    try {
        mkdirSync(dirname(RCS_PATH), { recursive: true })
        if (!existsSync(RCS_PATH)) return { users: {}, settings: { ...DEFAULTS } }
        const raw = JSON.parse(readFileSync(RCS_PATH, 'utf8'))
        return {
            users: raw.users || {},
            settings: { ...DEFAULTS, ...(raw.settings || {}) }
        }
    } catch {
        return { users: {}, settings: { ...DEFAULTS } }
    }
}

function saveDb(data) {
    mkdirSync(dirname(RCS_PATH), { recursive: true })
    writeFileSync(RCS_PATH, JSON.stringify(data, null, 2))
}

function userKey(jid) {
    return String(jid || '')
        .split('@')[0]
        .split(':')[0]
        .replace(/\D/g, '')
}

function getLimits() {
    const s = loadDb().settings || DEFAULTS
    return {
        maxSlots: Math.max(1, Number(s.maxSlots) || DEFAULTS.maxSlots),
        maxRepeat: Math.max(1, Number(s.maxRepeat) || DEFAULTS.maxRepeat),
        delayMs: Math.max(0, Number(s.delayMs) || DEFAULTS.delayMs)
    }
}

function slotsOf(jid) {
    const k = userKey(jid)
    return loadDb().users[k]?.rcs || {}
}

function saveSlot(jid, slot, packed) {
    const data = loadDb()
    const k = userKey(jid)
    const user = data.users[k] || { rcs: {} }
    user.rcs = { ...(user.rcs || {}), [String(slot)]: packed }
    data.users[k] = user
    saveDb(data)
}

function deleteSlot(jid, slot) {
    const data = loadDb()
    const k = userKey(jid)
    const user = data.users[k]
    if (!user?.rcs?.[String(slot)]) return false
    delete user.rcs[String(slot)]
    data.users[k] = user
    saveDb(data)
    return true
}

function nextFreeSlot(jid) {
    const have = slotsOf(jid)
    const { maxSlots } = getLimits()
    for (let i = 1; i <= maxSlots; i++) {
        if (!have[String(i)]) return i
    }
    return null
}

/* ── stiker ── */
function toNum(v) {
    if (v && typeof v === 'object' && typeof v.toNumber === 'function') {
        return v.toNumber()
    }
    if (v && typeof v === 'object' && 'low' in v) return Number(v.low) || 0
    return v
}

function stickerNodeOf(message) {
    if (!message) return null
    return (
        message.stickerMessage ||
        message.lottieStickerMessage?.message?.stickerMessage ||
        null
    )
}

/** Stiker di pesan INI atau di pesan yang di-reply. */
function stickerDariMsg(msg) {
    return stickerNodeOf(msg?.message) || stickerNodeOf(msg?.quoted?.message)
}

function packSticker(node) {
    if (!node) return null
    const out = {}
    for (const k of KEEP) {
        let v = node[k]
        if (v === undefined || v === null) continue
        if (BYTES.includes(k)) v = Buffer.from(v).toString('base64')
        else v = toNum(v)
        out[k] = v
    }
    if (!out.mediaKey || !out.directPath) return null
    return out
}

function unpackSticker(saved) {
    const out = { ...saved }
    for (const k of BYTES) {
        if (out[k]) out[k] = Buffer.from(out[k], 'base64')
    }
    if (out.fileLength !== undefined) out.fileLength = Number(out.fileLength)
    if (out.mediaKeyTimestamp !== undefined) {
        out.mediaKeyTimestamp = Number(out.mediaKeyTimestamp)
    }
    if (!out.mimetype) out.mimetype = 'image/webp'
    return out
}

/** Key pesan yang di-reply (dari msg.quoted — sudah dihitung handler). */
function parentKeyDari(msg) {
    const q = msg?.quoted?.key
    if (!q?.id) return null
    const key = {
        remoteJid: q.remoteJid || msg.from,
        fromMe: !!q.fromMe,
        id: String(q.id)
    }
    if (q.participant && String(key.remoteJid).endsWith('@g.us')) {
        key.participant = q.participant
    }
    return key
}

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms))
}

async function sendStickerReaction(
    client,
    chat,
    parentKey,
    saved,
    count = 1,
    delayMs = 350
) {
    const key = {
        remoteJid: parentKey.remoteJid || chat,
        fromMe: !!parentKey.fromMe,
        id: parentKey.id
    }
    if (parentKey.participant && String(chat).endsWith('@g.us')) {
        key.participant = parentKey.participant
    }

    const stickerMessage = unpackSticker(saved)
    let sent = 0

    for (let i = 0; i < count; i++) {
        const payload = {
            messageContextInfo: {
                messageAssociation: {
                    associationType: 11,
                    parentMessageKey: key
                }
            },
            stickerMessage
        }

        if (typeof client.message?.send !== 'function') {
            throw new Error('client.message.send tidak ada')
        }
        await client.message.send(chat, payload, {})
        sent++
        if (i < count - 1 && delayMs) await sleep(delayMs)
    }
    return sent
}

/* ── parse argumen ── */
function parseSlot(s) {
    const n = Number(String(s || '').replace(/\D/g, ''))
    if (!Number.isFinite(n) || n < 1 || n > RCS_ALIAS_MAX) return null
    return n
}

/**
 * Parse: "1 || 10" | "1|10" | "1 10" | "1"
 * → { slot, count }
 */
function parseSlotAndCount(argText, maxRepeat) {
    const raw = String(argText || '').trim()
    if (!raw) return { slot: null, count: 1 }

    let m = raw.match(/^(\d+)\s*\|\|\s*(\d+)\s*$/)
    if (!m) m = raw.match(/^(\d+)\s*\|\s*(\d+)\s*$/)
    if (m) {
        return {
            slot: parseSlot(m[1]),
            count: Math.min(maxRepeat, Math.max(1, Number(m[2]) || 1))
        }
    }

    const parts = raw.split(/\s+/).filter(Boolean)
    const slot = parseSlot(parts[0])
    let count = 1
    if (parts[1]) {
        const c = parseSlot(String(parts[1]).replace(/^[xX×]/, ''))
        if (c) count = Math.min(maxRepeat, Math.max(1, c))
    }
    return { slot, count }
}

/* ── inti command ── */
async function jalankan(msg) {
    const cmd = String(msg.command ?? '').toLowerCase()
    const argText = String(msg.text ?? '').trim()
    const parts = argText.split(/\s+/).filter(Boolean)
    const pfx = msg.prefix || ''
    const ownerJid = msg.sender || msg.event?.key?.participant || msg.from
    const { maxSlots, maxRepeat, delayMs } = getLimits()

    const sukses = async (teks) => {
        await msg.react('✅').catch(() => {})
        return msg.reply(teks)
    }

    if (cmd === 'listrcs' || cmd === 'rcslist') {
        const slots = slotsOf(ownerJid)
        const keys = Object.keys(slots)
            .map(Number)
            .filter((n) => n >= 1)
            .sort((a, b) => a - b)
        if (!keys.length) {
            return msg.reply(
                `📭 Belum ada stiker RCS.\nReply stiker + *${pfx}addrcs*`
            )
        }
        const lines = keys.map(
            (k) =>
                `• *${k}* — ${slots[String(k)]?.isAnimated ? 'anim' : 'static'}`
        )
        return sukses(
            `乂 *RCS SLOTS* (${keys.length}/${maxSlots})\n\n` +
                lines.join('\n') +
                `\n\nSpam: *${pfx}rcs 1 || 10*`
        )
    }

    if (cmd === 'delrcs') {
        const slot = parseSlot(parts[0])
        if (!slot) {
            return msg.reply(`❌ *${pfx}delrcs <slot>*`)
        }
        const ok = deleteSlot(ownerJid, slot)
        return sukses(
            ok ? `✅ Slot RCS *${slot}* dihapus.` : `❌ Slot *${slot}* kosong.`
        )
    }

    if (cmd === 'addrcs') {
        const node = stickerDariMsg(msg)
        if (!node) {
            return msg.reply(
                `❌ *Reply stiker* dulu, lalu *${pfx}addrcs [slot]*`
            )
        }
        const packed = packSticker(node)
        if (!packed) {
            return msg.reply(
                '❌ Stiker tidak punya mediaKey/directPath (tidak bisa disimpan).'
            )
        }
        let slot = parseSlot(parts[0])
        if (!slot) {
            slot = nextFreeSlot(ownerJid)
            if (!slot) {
                return msg.reply(`❌ Slot penuh (max ${maxSlots}).`)
            }
        }
        if (slot > maxSlots) return msg.reply(`❌ Slot max *${maxSlots}*.`)
        saveSlot(ownerJid, slot, packed)
        return sukses(
            `✅ Stiker disimpan ke slot *${slot}*\n` +
                `Pakai: reply pesan + *${pfx}rcs ${slot}* / *${pfx}rcs ${slot} || 10*`
        )
    }

    let slot = null
    let count = 1
    const mAlias = cmd.match(/^rcs(\d+)$/)
    if (mAlias) {
        slot = parseSlot(mAlias[1])
        // rcs1 || 10  → arg = "|| 10" atau "10"
        const rest = argText.replace(/^\|\|\s*/, '').trim()
        if (argText.includes('||') || argText.includes('|')) {
            const m = argText.match(/\|\|?\s*(\d+)/)
            count = m
                ? Math.min(maxRepeat, Math.max(1, Number(m[1]) || 1))
                : 1
        } else if (rest) {
            count = Math.min(maxRepeat, Math.max(1, parseSlot(rest) || 1))
        }
    } else if (cmd === 'rcs') {
        const parsed = parseSlotAndCount(argText, maxRepeat)
        slot = parsed.slot
        count = parsed.count
    } else {
        return msg.reply(
            `乂 *RCS*\n` +
                `• ${pfx}addrcs [slot] — reply stiker\n` +
                `• ${pfx}rcs <slot> — 1×\n` +
                `• ${pfx}rcs <slot> || <n> — spam\n` +
                `  contoh: *${pfx}rcs 1 || 10*\n` +
                `• ${pfx}rcs1 || 5\n` +
                `• ${pfx}delrcs · ${pfx}listrcs`
        )
    }

    if (!slot) {
        return msg.reply(
            `❌ Format: *${pfx}rcs <slot> || <n>*\nContoh: *${pfx}rcs 1 || 10*`
        )
    }
    count = Math.min(maxRepeat, Math.max(1, count))

    const saved = slotsOf(ownerJid)[String(slot)]
    if (!saved) {
        return msg.reply(
            `❌ Slot *${slot}* kosong.\nReply stiker + *${pfx}addrcs ${slot}*`
        )
    }

    const parentKey = parentKeyDari(msg)
    if (!parentKey?.id) {
        return msg.reply('❌ Reply pesan yang mau di-react stiker.')
    }

    try {
        const n = await sendStickerReaction(
            msg.client,
            msg.from,
            parentKey,
            saved,
            count,
            delayMs
        )
        return sukses(`✅ RCS slot *${slot}* ×${n}`)
    } catch (err) {
        await msg.react('❌').catch(() => {})
        return msg.reply(
            `❌ Gagal RCS:\n${String(err?.message || err).slice(0, 200)}`
        )
    }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        await jalankan(msg)
    } catch (err) {
        if (debugAktif()) logError('rcs', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'rcs', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['rcs'],
        Alias: [
            'addrcs', 'delrcs', 'listrcs', 'rcslist',
            'rcs1', 'rcs2', 'rcs3', 'rcs4', 'rcs5',
            'rcs6', 'rcs7', 'rcs8', 'rcs9', 'rcs10',
            'rcs11', 'rcs12', 'rcs13', 'rcs14', 'rcs15',
            'rcs16', 'rcs17', 'rcs18', 'rcs19', 'rcs20'
        ],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕣𝕔𝕤',
            '',
            '❓ Reaksi Stiker (RCS): simpan stiker ke slot, terus pakai buat nge-react pesan orang pakai stiker itu.',
            '📌 Contoh: <prefix>addrcs 1 — reply stiker dulu',
            '📌 Contoh: <prefix>rcs 1 || 10 — reply pesan, spam 10×',
            '📌 Contoh: <prefix>listrcs · <prefix>delrcs 1'
        ],
        proses: ['⏳ Sedang Memproses RCS, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
