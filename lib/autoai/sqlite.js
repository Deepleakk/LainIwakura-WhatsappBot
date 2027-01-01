/**
 * sqlite.js — akses DATABASE SQLite buat autoai (tool `<sqlite>`).
 *
 * READ-ONLY & WHITELIST:
 *   • db `crm`   → `data/crmdb.db`       tabel: messages
 *   • db `store` → `.auth/state.sqlite`  tabel: mailbox_messages, mailbox_threads,
 *                                        mailbox_contacts
 *
 * Tabel auth/session (auth_credentials, signal_*, prekey, appstate_*,
 * privacy_tokens, sender_*) SENGAJA GAK BISA DIAKSES — itu credential login,
 * bukan data chat.
 *
 * Cuma SELECT / WITH (single statement). Insert/update/delete/pragma/attach/dll
 * ditolak SEBELUM nyentuh db, plus koneksi dibuka `readonly` + `query_only`
 * (2 lapis). Blob diringkas jadi `<blob N bytes>` (ga pernah mentahan di prompt).
 *
 * Hasil selalu object (ga throw):
 *   { ok, db, sql, columns, rows, count, truncated, ms }
 *   gagal → { ok:false, error, code }
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import Database from 'better-sqlite3'
import { proto } from 'zapo-js'

const AKAR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * Sumber db yg boleh diakses. `file` sengaja MUTABLE (dipake test buat ngarahin
 * ke fixture) — implementasi selalu baca `SUMBER[id].file` saat dipanggil.
 */
export const SUMBER = {
    crm: {
        id: 'crm',
        label: 'crmdb — pesan mentah yg disimpen bot',
        file: path.join(AKAR, 'data', 'crmdb.db'),
        tabel: ['messages']
    },
    store: {
        id: 'store',
        label: 'state.sqlite — arsip mailbox zapo',
        file: path.join(AKAR, '.auth', 'state.sqlite'),
        tabel: ['mailbox_messages', 'mailbox_threads', 'mailbox_contacts']
    }
}

export const MAKS_BARIS = 50
const MAKS_SEL = 400
const MAKS_CHAR_ROWS = 12000

// perintah yg nulis / ngubah / ngebongkar db
const KATA_TERLARANG = /\b(insert|update|delete|replace|drop|alter|create|attach|detach|pragma|vacuum|reindex|load_extension|begin|commit|rollback|savepoint|release)\b/i
const TABEL_INTERNAL = /\b(sqlite_master|sqlite_schema|sqlite_temp_master|sqlite_sequence)\b/i
const RE_TABEL = /\b(?:from|join)\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([A-Za-z_][\w$]*))/gi

const koneksi = new Map()

/** buka (atau ambil cache) koneksi readonly */
function buka(dbId) {
    const s = SUMBER[dbId]
    if (!s) {
        return { ok: false, code: 'EDBID', error: `db "${dbId}" ga dikenal (pilihan: ${Object.keys(SUMBER).join(', ')})` }
    }
    if (!fs.existsSync(s.file)) {
        return { ok: false, code: 'ENOFILE', error: `file db belum ada: ${path.relative(AKAR, s.file)}` }
    }
    let db = koneksi.get(s.file)
    if (!db) {
        try {
            db = new Database(s.file, { readonly: true, fileMustExist: true })
            db.pragma('query_only = 1')
            db.pragma('busy_timeout = 4000')
            koneksi.set(s.file, db)
        } catch (e) {
            return { ok: false, code: 'EOPEN', error: `gagal buka db: ${e.message}` }
        }
    }
    return { ok: true, db, sumber: s }
}

/** daftar db yg boleh diakses + tabelnya (buat dikasih tau ke model) */
export function daftarSumber() {
    return Object.values(SUMBER).map((s) => ({
        id: s.id,
        label: s.label,
        file: path.relative(AKAR, s.file),
        ada: fs.existsSync(s.file),
        tabel: [...s.tabel]
    }))
}

/** validasi SQL user: 1 statement, SELECT/WITH doang, tanpa kata terlarang */
export function validasiSql(sql) {
    const mentah = typeof sql === 'string' ? sql.trim() : ''
    if (!mentah) return { ok: false, code: 'ESQL', error: 'SQL kosong' }
    const s = mentah.replace(/;\s*$/, '').trim()
    if (s.includes(';')) return { ok: false, code: 'EMULTI', error: 'cuma boleh 1 statement (jangan pake ";")' }
    if (!/^(select|with)\b/i.test(s)) return { ok: false, code: 'ESQLTYPE', error: 'cuma SELECT / WITH yg boleh' }
    if (KATA_TERLARANG.test(s)) return { ok: false, code: 'EDML', error: 'perintah nulis/ubah db (insert/update/delete/pragma/dll) dilarang' }
    if (TABEL_INTERNAL.test(s)) return { ok: false, code: 'ETABEL', error: 'tabel internal sqlite ga boleh dibaca' }
    return { ok: true, sql: s }
}

/** tabel yg disebut di SQL (buat cek whitelist) */
export function tabelDipakai(sql) {
    const out = new Set()
    let m
    RE_TABEL.lastIndex = 0
    while ((m = RE_TABEL.exec(String(sql)))) {
        const nama = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim()
        if (nama) out.add(nama)
    }
    return [...out]
}

/** ringkas 1 sel biar aman masuk prompt */
function ringkasSel(v) {
    if (v == null) return null
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) return `<blob ${v.length} bytes>`
    if (typeof v === 'string') return v.length > MAKS_SEL ? `${v.slice(0, MAKS_SEL)}…` : v
    if (typeof v === 'number' || typeof v === 'boolean') return v
    return String(v)
}

/**
 * Skema db (tabel whitelist + kolom + jumlah baris).
 * Dipakai buat ngenalin model ke isi db sebelum nulis SQL.
 */
export function skema(dbId) {
    const mulai = Date.now()
    const b = buka(dbId)
    if (!b.ok) return { ok: false, db: dbId, error: b.error, code: b.code, ms: Date.now() - mulai }
    try {
        const tabel = b.sumber.tabel.map((nama) => {
            let kolom = []
            try {
                kolom = b.db.prepare(`PRAGMA table_info("${nama}")`).all()
                    .map((c) => ({ nama: c.name, tipe: c.type }))
            } catch { /* tabel ga ada di file ini */ }
            let rows = 0
            try {
                rows = b.db.prepare(`SELECT COUNT(*) AS c FROM "${nama}"`).get()?.c ?? 0
            } catch { rows = 0 }
            return { nama, kolom, rows }
        })
        return { ok: true, db: dbId, label: b.sumber.label, file: path.relative(AKAR, b.sumber.file), tabel, ms: Date.now() - mulai }
    } catch (e) {
        return { ok: false, db: dbId, error: `gagal baca skema: ${e.message}`, code: 'ESQLERR', ms: Date.now() - mulai }
    }
}

/**
 * Jalanin SELECT read-only.
 * @param {'crm'|'store'} dbId
 * @param {string} sql
 * @param {{ maksBaris?: number }} [opts]
 */
export function querySql(dbId, sql, opts = {}) {
    const mulai = Date.now()
    const v = validasiSql(sql)
    if (!v.ok) return { ok: false, db: dbId, error: v.error, code: v.code, ms: 0 }

    const b = buka(dbId)
    if (!b.ok) return { ok: false, db: dbId, error: b.error, code: b.code, ms: Date.now() - mulai }

    const dipakai = tabelDipakai(v.sql)
    const boleh = new Set(b.sumber.tabel)
    const haram = dipakai.filter((t) => !boleh.has(t))
    if (haram.length) {
        return {
            ok: false, db: dbId, code: 'ETABEL', ms: Date.now() - mulai,
            error: `tabel ${haram.join(', ')} ga boleh diakses (boleh: ${[...boleh].join(', ')})`
        }
    }

    const maks = Math.max(1, Math.min(Number(opts.maksBaris ?? MAKS_BARIS) || MAKS_BARIS, 500))
    try {
        const stmt = b.db.prepare(v.sql)
        let columns = []
        try { columns = (stmt.columns?.() ?? []).map((c) => c.name ?? c.column ?? '') } catch { /* fallback */ }

        const rows = []
        let truncated = false
        let chars = 0
        for (const r of stmt.iterate()) {
            if (rows.length >= maks) { truncated = true; break }
            const row = {}
            for (const [k, val] of Object.entries(r)) row[k] = ringkasSel(val)
            chars += JSON.stringify(row).length
            if (chars > MAKS_CHAR_ROWS && rows.length >= 1) { truncated = true; break }
            rows.push(row)
            if (chars > MAKS_CHAR_ROWS) { truncated = true; break }
        }
        return {
            ok: true, db: dbId, sql: v.sql,
            columns: columns.length ? columns : Object.keys(rows[0] ?? {}),
            rows, count: rows.length, truncated,
            ms: Date.now() - mulai
        }
    } catch (e) {
        return { ok: false, db: dbId, error: `SQL error: ${e.message}`, code: 'ESQLERR', ms: Date.now() - mulai }
    }
}

/** bersihin objek proto biar aman & ringkas masuk prompt */
function bersihkanProto(v, kedalaman = 0) {
    if (v == null) return undefined
    if (kedalaman > 6) return '…'
    if (v instanceof Uint8Array) return `<blob ${v.length} bytes>`
    if (Array.isArray(v)) {
        const arr = v.map((x) => bersihkanProto(x, kedalaman + 1)).filter((x) => x !== undefined)
        return arr.length ? arr : undefined
    }
    if (typeof v === 'object') {
        const o = {}
        for (const [k, val] of Object.entries(v)) {
            if (k === '$typeName' || val == null) continue
            if (Array.isArray(val) && val.length === 0) continue
            const c = bersihkanProto(val, kedalaman + 1)
            if (c !== undefined) o[k] = c
        }
        return Object.keys(o).length ? o : undefined
    }
    if (typeof v === 'string' && v.length > 300) return `${v.slice(0, 300)}…`
    if (typeof v === 'bigint') return String(v)
    return v
}

/**
 * Baca PESAN MENTAH (proto asli, bukan teks rapi) dari arsip mailbox.
 * Ini yg dipake kalau ai disuruh "baca mentahan pesannya".
 *
 * @param {{ db?: 'store'|'crm', jid?: string, limit?: number,
 *           dariSaya?: boolean, decode?: boolean }} [o]
 * @returns {{ ok: boolean, db: string, jid?: string, count?: number,
 *             pesan?: Array, error?: string, code?: string, ms: number }}
 */
export function bacaPesanMentah(o = {}) {
    const mulai = Date.now()
    const dbId = o.db ?? 'store'
    const b = buka(dbId)
    if (!b.ok) return { ok: false, db: dbId, error: b.error, code: b.code, ms: Date.now() - mulai }
    if (!b.sumber.tabel.includes('mailbox_messages')) {
        return { ok: false, db: dbId, code: 'ETABEL', error: `db ${dbId} ga punya tabel mailbox_messages`, ms: Date.now() - mulai }
    }
    const limit = Math.max(1, Math.min(Number(o.limit ?? 5) || 5, 20))
    const where = []
    const arg = []
    if (o.jid) { where.push('thread_jid = ?'); arg.push(String(o.jid)) }
    if (typeof o.dariSaya === 'boolean') { where.push('from_me = ?'); arg.push(o.dariSaya ? 1 : 0) }
    const sql = `SELECT message_id, thread_jid, sender_jid, participant_jid, from_me, timestamp_ms, message_bytes
                 FROM mailbox_messages${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY timestamp_ms DESC LIMIT ?`
    try {
        const rows = b.db.prepare(sql).all(...arg, limit)
        const pesan = rows.map((r) => {
            const satu = {
                messageId: r.message_id,
                chat: r.thread_jid,
                sender: r.participant_jid || r.sender_jid,
                fromMe: r.from_me === 1,
                at: r.timestamp_ms ? new Date(Number(r.timestamp_ms)).toISOString() : null,
                bytes: r.message_bytes?.length ?? 0
            }
            if (o.decode !== false && r.message_bytes?.length) {
                try {
                    const dec = proto.Message.decode(new Uint8Array(r.message_bytes))
                    const j = bersihkanProto(JSON.parse(JSON.stringify(dec)))
                    satu.raw = j !== undefined
                        ? j
                        : { unknown: `<${r.message_bytes.length} bytes, ga bisa di-decode>` }
                } catch (e) {
                    satu.raw = { error: `decode gagal: ${e.message}` }
                }
            } else {
                satu.raw = `<blob ${r.message_bytes?.length ?? 0} bytes>`
            }
            return satu
        })
        return { ok: true, db: dbId, jid: o.jid ?? null, count: pesan.length, pesan, ms: Date.now() - mulai }
    } catch (e) {
        return { ok: false, db: dbId, error: `gagal baca pesan: ${e.message}`, code: 'ESQLERR', ms: Date.now() - mulai }
    }
}

/** tutup semua koneksi (dipake test / shutdown) */
export function tutupSemua() {
    for (const db of koneksi.values()) {
        try { db.close() } catch { /* ignore */ }
    }
    koneksi.clear()
}

export default { daftarSumber, skema, querySql, bacaPesanMentah, validasiSql, tabelDipakai, tutupSemua, SUMBER, MAKS_BARIS }
