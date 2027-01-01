/**
 * agent.js — ORKESTRATOR autoai: 1 pesan user → 1 balasan akhir.
 *
 * Nyambungin semua modul:
 *   agent-promptsystem.md  → system prompt
 *   persona.js             → persona per-grup (AutoAIPersona)
 *   history.js             → path file history (AI baca sendiri pake <history>)
 *   ai.js                  → Gemini (vision kalau ada gambar)
 *   loopagent.js           → eksekusi tool & loop sampai ga ada tool
 *   terminal/fetchweb/sqlite/commands → handler tool
 *
 * PENTING: TIDAK ADA injeksi isi history ke prompt — cuma path-nya.
 *
 * API:
 *   muatSystem()          → isi agent-promptsystem.md (cache by mtime)
 *   levelDari(msg)        → 'owner'|'admin'|'premium'|'user'
 *   namaUser(msg)         → pushName / nomor
 *   petaHandler({msg})    → handler 5 tool
 *   jalankanAgent({ msg, nama, jid, personaNama, teks, gambar, simpan })
 *     → { ok, balasan, langkah, tools, tersimpan, ms, error? }
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

import { tanyaAI, PROMPT_GAMBAR } from './ai.js'
import { loopAgent } from './loopagent.js'
import { barisChat } from './prompt.js'
import { muatPersona } from './persona.js'
import { teksHistoryChat } from './history.js'
import { tambahTurn, bacaTeksHistory, pathRelatifHistory, formatWaktu } from './history.js'
import { jalanTerminal } from './terminal.js'
import { fetchWeb } from './fetchweb.js'
import { querySql, daftarSumber } from './sqlite.js'
import { eksekusiCommand, daftarCommand } from './commands.js'

const AKAR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

// history chat yg ditempel langsung ke prompt (biar AI ga baca file dulu)
export const MAKS_HISTORY_TURN = 20
export const MAKS_HISTORY_CHAR = 4000
export const FILE_SISTEM = path.join(AKAR, 'lib', 'autoai', 'agent-promptsystem.md')

const cache = { mtime: 0, isi: '' }

/** isi prompt system (agent-promptsystem.md), di-cache sampe file berubah */
export function muatSystem() {
    try {
        const st = fs.statSync(FILE_SISTEM)
        if (st.mtimeMs !== cache.mtime) {
            cache.isi = fs.readFileSync(FILE_SISTEM, 'utf8')
            cache.mtime = st.mtimeMs
        }
        return cache.isi
    } catch {
        return ''
    }
}

/**
 * Info waktu buat prompt (biar AI tau "hari ini/kemarin").
 * @returns {string} contoh: 'Jumat, 23 Oktober 2026 pukul 15.28 WIB'
 */
export function infoWaktu(at = new Date()) {
    const d = at instanceof Date ? at : new Date(at)
    const t = Number.isNaN(d.getTime()) ? new Date() : d
    try {
        return new Intl.DateTimeFormat('id-ID', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZoneName: 'short'
        }).format(t)
    } catch {
        return formatWaktu(t)
    }
}

/** level user dari flag msg */
export function levelDari(msg) {
    if (!msg) return 'user'
    if (msg.isOwner) return 'owner'
    if (msg.isAdmin) return 'admin'
    if (msg.isPremium) return 'premium'
    return 'user'
}

/** nama user buat history */
export function namaUser(msg) {
    const n = msg?.pushName || msg?.senderName || msg?.senderNumber || msg?.senderBare
    return String(n ?? '').trim() || 'User'
}

/** tipe pesan (buat quoted/media) */
function tipeDari(m = {}) {
    let raw = m.message || m.rawMessage || m || {}
    raw = raw.documentWithCaptionMessage?.message
        ?? raw.viewOnceMessage?.message
        ?? raw.viewOnceMessageV2?.message
        ?? raw.viewOnceMessageV2Extension?.message
        ?? raw.ephemeralMessage?.message
        ?? raw
    if (raw.imageMessage) return 'image'
    if (raw.stickerMessage) return 'sticker'
    if (raw.videoMessage) return 'video'
    if (raw.audioMessage) return 'audio'
    if (raw.documentMessage) return 'document'
    return 'text'
}

/** quoted chat (pesan yg di-reply user) */
export function kutipanDari(msg) {
    const q = msg?.quoted
    if (!q) return null
    const tipe = tipeDari(q)
    const isi = String(q.text ?? q.caption ?? q.body ?? '').trim()
    return { nama: q.pushName || q.senderName || q.senderNumber || 'User', tipe, teks: isi }
}

/** media yg DIKIRIM user (bukan quoted) */
export function mediaDari(msg) {
    if (!msg) return null
    const raw = msg.message || msg.rawMessage || {}
    const m = raw.imageMessage || raw.videoMessage || raw.documentMessage
        || raw.documentWithCaptionMessage?.message?.documentMessage
    if (!m) return null
    return { mimetype: m.mimetype || m.mimeType || '', caption: String(m.caption ?? '').trim() }
}

const ringkasInput = (isi) => {
    const s = String(isi ?? '').replace(/\s+/g, ' ').trim()
    return s.length > 160 ? `${s.slice(0, 160)}…` : s
}

/** format hasil fetchweb jadi output tool */
function formatFetchweb(r) {
    if (!r.ok) return { ok: false, output: `ERROR: ${r.error}${r.code ? ` (${r.code})` : ''}` }
    const kepala = [
        `URL: ${r.finalUrl}`,
        `Status: ${r.status}`,
        r.title ? `Title: ${r.title}` : '',
        r.description ? `Description: ${r.description}` : ''
    ].filter(Boolean).join('\n')
    return { ok: true, output: `${kepala}\n\n${r.text}` }
}

/** format hasil sqlite jadi output tool */
function formatSqlite(isi, opts = {}) {
    const mentah = String(isi ?? '').trim()
    const idx = mentah.indexOf('|')
    const db = (idx > 0 ? mentah.slice(0, idx) : 'store').trim().toLowerCase()
    const sql = (idx > 0 ? mentah.slice(idx + 1) : mentah).trim()
    if (!sql) {
        return { ok: false, output: `Format: db | SQL\nDB: ${daftarSumber().map((s) => s.id).join(', ')}` }
    }
    const r = querySql(db, sql, opts)
    if (!r.ok) return { ok: false, output: `ERROR: ${r.error}${r.code ? ` (${r.code})` : ''}` }
    const rows = r.rows.map((x) => JSON.stringify(x)).join('\n')
    return {
        ok: true,
        output: `${r.count} baris${r.truncated ? ` (dipotong dari ${r.db})` : ''} · kolom: ${r.columns.join(', ')}\n${rows || '(kosong)'}`
    }
}

/**
 * Handler 5 tool (dipake loopagent).
 * @param {{ msg: object, nama?: string, jid?: string }} o
 */
export function petaHandler(o = {}) {
    const { msg, nama = '', jid = '' } = o
    return {
        terminal: async (isi) => {
            const r = await jalanTerminal(isi, { timeoutMs: o.timeoutMs })
            const output = r.ditolak
                ? `DITOLAK: ${r.error}`
                : `${r.output || '(tanpa output)'}${r.timeout ? '\n(tIMEOUT)' : ''}\nexit: ${r.code}`
            return { ok: r.ok, output }
        },
        fetchweb: async (isi) => formatFetchweb(await fetchWeb(isi)),
        sqlite: async (isi) => formatSqlite(isi),
        history: async (isi) => {
            const ekor = Number(String(isi ?? '').replace(/\D/g, '')) || 0
            const r = bacaTeksHistory(nama, jid, { ekor })
            if (!r.ok) return { ok: false, output: `ERROR: ${r.error}` }
            if (!r.ada) return { ok: true, output: '(history chat ini masih kosong)' }
            return { ok: true, output: r.teks }
        },
        commands: async (isi) => {
            const [namaCmd, ...sisa] = String(isi ?? '').trim().split(/\s+/)
            const key = String(namaCmd ?? '').toLowerCase()
            // <commands>list [kata]</commands> → DAFTAR nama command (bukan eksekusi).
            // Biar AI tau menu bot tanpa harus nebak / manggil satu-satu.
            if (key === 'list' || key === 'daftar' || key === 'menu-list') {
                const semua = daftarCommand()
                const cari = sisa.join(' ').trim().toLowerCase()
                const hasil = cari ? semua.filter((n) => n.includes(cari)) : semua
                return {
                    ok: true,
                    output: `${hasil.length}/${semua.length} command${cari ? ` (filter "${cari}")` : ''}: ${hasil.join(', ')}`
                }
            }
            const r = await eksekusiCommand({ nama: namaCmd, args: sisa, msg })
            return { ok: r.ok, output: r.output ?? `ERROR: ${r.error}` }
        }
    }
}

/**
 * Jalanin autoai buat 1 pesan user.
 * @param {{ msg: object, nama?: string, jid?: string, personaNama?: string,
 *           teks?: string, gambar?: Buffer|null, system?: string,
 *           handlers?: object, ai?: Function, simpan?: boolean,
 *           maksLangkah?: number, maksTag?: number }} o
 */
export async function jalankanAgent(o = {}) {
    const mulai = Date.now()
    const msg = o.msg
    const nama = String(o.nama ?? '')
    const jid = String(o.jid ?? msg?.from ?? '')
    const personaNama = String(o.personaNama ?? '').trim()
    // parseMessage() nyimpen teks di `.body` (ga ada `.text`!) — dulu ini
    // bikin autoai diem karena prompt kosong (EKOSONG).
    let teks = String(o.teks ?? msg?.text ?? msg?.body ?? msg?.quoted?.text ?? msg?.quoted?.body ?? '').trim()
    const gambar = o.gambar ?? null
    // kirim gambar doang (tanpa teks) → pake prompt default vision
    if (!teks && gambar) teks = PROMPT_GAMBAR
    if (!teks && !gambar) {
        return { ok: false, code: 'EKOSONG', error: 'pesan user kosong (teks & gambar kosong)', langkah: 0, tools: [], ms: 0 }
    }

    const system = o.system ?? muatSystem()
    const persona = personaNama ? muatPersona(personaNama) : { ok: true, ada: false, isi: '' }
    const kutipan = kutipanDari(msg)
    const media = mediaDari(msg)
    // TEKS USER SELALU BAWA QUOTED-NYA (`(quoted chat: …)`) + media
    const promptAI = barisChat({ nama: namaUser(msg), teks, quoted: kutipan, media })
    const catatan = [
        `history: ${pathRelatifHistory(nama, jid)}`,
        `chat: ${nama || jid}`,
        `waktu: ${infoWaktu()}`,
        ...(Array.isArray(o.catatan) ? o.catatan : o.catatan ? [o.catatan] : [])
    ]
    // history chat INLINE (paling bawah prompt, sebelum tools) — file .md tetep
    // jadi arsip; `history: <path>` di catatan buat baca baris yg lebih lama.
    const history = teksHistoryChat(nama, jid, { maksTurn: MAKS_HISTORY_TURN, maksChar: MAKS_HISTORY_CHAR })
    const handlers = o.handlers ?? petaHandler({ msg, nama, jid, timeoutMs: o.timeoutMs })
    const instructions = [system, persona?.isi].filter(Boolean).join('\n\n')
    const aiAsli = async (prompt) => tanyaAI({ teks: prompt, gambar, instructions })
    const ai = o.ai ?? aiAsli

    const hasil = await loopAgent({
        system,
        persona: persona?.isi ?? '',
        personaNama,
        prompt: promptAI,
        history,
        catatan,
        handlers,
        ai,
        maksLangkah: o.maksLangkah,
        maksTag: o.maksTag
    })

    const waktu = formatWaktu()
    let tersimpan = null
    if (o.simpan !== false) {
        const toolRuns = (hasil.tools ?? []).map((t) => ({
            nama: t.nama,
            input: ringkasInput(t.isi),
            status: t.ok ? 'ok' : 'gagal',
            ms: 0,
            output: String(t.output ?? '').slice(0, 4000)
        }))
        tersimpan = tambahTurn(nama, jid, {
            persona: personaNama,
            user: { nama: namaUser(msg), at: waktu, level: levelDari(msg), teks, quoted: kutipan, media },
            agent: hasil.ok
                ? { at: waktu, persona: personaNama, durasi: Number(((Date.now() - mulai) / 1000).toFixed(1)), teks: hasil.balasan, tools: toolRuns }
                : null
        })
    }

    return { ...hasil, tersimpan, ms: Date.now() - mulai }
}

export default { jalankanAgent, muatSystem, petaHandler, levelDari, namaUser, kutipanDari, mediaDari, infoWaktu }
