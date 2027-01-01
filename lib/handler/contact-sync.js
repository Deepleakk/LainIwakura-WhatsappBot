/**
 * contact-sync.js — Sinkron kontak WA dari store sqlite → lid-cache.
 *
 * Kontak user sendiri ada di tabel `mailbox_contacts` (app-state sync),
 * kolom: jid, display_name, push_name, lid, phone_number. Tanpa sync ini,
 * kontak yang belum pernah ngobrol sama bot ga ke-cache → pengiriman status bisa gagal.
 *
 * Dipanggil dari socket.js pas connection open + tiap interval.
 * Pake node:sqlite (bawaan Node 22) — readOnly, aman walau store dipakai client.
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { upsertManyBackground, LID_CACHE_PATH } from './lid-cache.js'
import { logWarn } from "./log.js"

const isValidPhone = (n) => /^\d{10,15}$/.test(n)
const digits = (v) => String(v ?? '').replace(/\D/g, '')

// ── Pemicu fetch kontak ──────────────────────────────────────────────────────
// Marker DULU di node_modules/fetch-kontak/<session>.txt (folder penanda).
// PERMINTAAN OWNER 2026-12-31: pindah ke database/ dan ganti folder jadi SATU
// file marker dengan ekstensi sendiri → `database/sync.lid`.
// Isinya nama session yang udah pernah fetch (satu per baris), jadi walau
// filenya cuma satu, jadibot/<nama> tetap kehitung per-session.
// Catatan: `data/` (folder lama) udah dihapus — nggak dipakai sama sekali.
const MARKER_PATH = './database/sync.lid'

/** Baca isi marker → Set nama session (kosong kalau file belum ada). */
function bacaMarker() {
    try {
        return new Set(
            readFileSync(MARKER_PATH, 'utf8')
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean)
        )
    } catch { return new Set() }
}

/**
 * Cek perlu fetch kontak ga (2 pemicu OR) — murah, cuma existsSync + baca kecil.
 * @param {string} session 'utama' utk bot utama / <nama> utk jadibot
 * @param {string} lidCachePath path lid-cache session (database/ atau jadibot/<n>/)
 * @returns {boolean} true = perlu fetch
 */
export function shouldSyncContacts(session, lidCachePath) {
    // pemicu 1: lid-cache session belum ada (bot pertama kali jalan)
    if (!existsSync(lidCachePath)) return true
    // pemicu 2: session ini belum ada di database/sync.lid
    if (!bacaMarker().has(String(session ?? ''))) return true
    return false
}

/** Tandai session udah pernah fetch (tulis nama session ke database/sync.lid). */
function markFetched(session) {
    try {
        const set = bacaMarker()
        const nama = String(session ?? '')
        if (!nama || set.has(nama)) return
        mkdirSync(dirname(MARKER_PATH), { recursive: true })
        writeFileSync(MARKER_PATH, [...set, nama].join('\n') + '\n')
    } catch { /* database readonly? bukan alasan gagal sync */ }
}

/**
 * Sinkron kontak WA dari store sqlite → lid-cache, sepenuhnya di BACKGROUND.
 *
 * Baca sqlite + merge dijalankan setelah event loop lega (setImmediate), jadi
 * connection open langsung balik dan bot bisa nerima pesan lebih dulu sambil
 * lid kontak ke-fetch. Merge-nya chunked (upsertManyBackground) + yield tiap
 * chunk, jadi ga pernah nge-block event loop lama.
 *
 * @param {string} dbPath path ke state.sqlite (utama atau jadibot/<n>)
 * @param {object} opts session='utama'|<nama> utk pemicu, lidCachePath path
 *                       lid-cache session, onDone(list) dipanggil selesai
 * @returns {void} fire-and-forget (ga nunggu selesai)
 */
export function syncContactsFromStore(dbPath = './.auth/state.sqlite', { session, lidCachePath, onDone } = {}) {
    // PEMICU: cek dulu (2 kondisi OR) — kalau ga perlu, skip total (hemat RAM/proses)
    if (session && lidCachePath && !shouldSyncContacts(session, lidCachePath)) {
        onDone?.([])
        return
    }
    if (!existsSync(dbPath)) { onDone?.([]); return }
    // defer baca sqlite ke belakang event loop biar caller (connection open)
    // ga ikut nunggu I/O sync ini
    setImmediate(() => {
        let db
        let total = 0
        const items = []
        try {
            db = new DatabaseSync(dbPath, { readOnly: true })
            const rows = db.prepare(
                'SELECT jid, display_name, push_name, lid, phone_number FROM mailbox_contacts'
            ).all()
            total = rows.length
            for (const r of rows) {
                const pn = digits(r.phone_number)
                // lid: kolom lid, ATAU dari jid (bentuk 12345@lid — paling sering keisi)
                const jidLid = /@lid$/.test(String(r.jid ?? '')) ? digits(String(r.jid).split('@')[0]) : ''
                const lid = digits(r.lid) || jidLid
                // fallback: kalo phone_number kosong, coba ambil dari jid (62xx@s.whatsapp.net)
                const jidNum = /^\d+@s\.whatsapp\.net$/.test(String(r.jid ?? '')) ? digits(String(r.jid).split('@')[0]) : ''
                const number = isValidPhone(pn) ? pn : (isValidPhone(jidNum) ? jidNum : '')
                if (!number && !lid) continue
                items.push({ name: String(r.display_name || r.push_name || '').trim(), number, lid })
            }
        } catch (err) {
            logWarn(`⚠️ contact-sync gagal baca ${dbPath}: ${err.message}`)
            onDone?.([])
            return
        } finally {
            try { db?.close() } catch { }
        }
        // baca sukses → tandai fetched walau 0 item (sqlitenya kebaca beres)
        if (session) markFetched(session)
        if (!items.length) { onDone?.([]); return }

        // merge chunked di background → yield ke event loop tiap chunk
        upsertManyBackground(items)
            .then(() => {
                console.log(`📇 contact-sync: ${items.length}/${total} kontak dari ${dbPath} ke-cache`)
                onDone?.(items)
            })
            .catch(err => {
                logWarn(`⚠️ contact-sync merge gagal: ${err.message}`)
                onDone?.([])
            })
    })
}

/**
 * Sync kontak semua session yang aktif (utama + jadibot yang nyambung).
 * Fire-and-forget — semua jalan di background, lewat pemicu per-session.
 * @param {string[]} extraDbPaths path sqlite tambahan (jadibot/<n>/state.sqlite)
 */
export function syncAllContacts(extraDbPaths = []) {
    syncContactsFromStore('./.auth/state.sqlite',
        { session: 'utama', lidCachePath: LID_CACHE_PATH })
    for (const p of extraDbPaths) {
        if (!p) continue
        // '<...>/state.sqlite' → '<...>/lid-cache.json', session = nama folder jadibot
        const dir = p.replace(/[/\\][^/\\]+$/, '')
        const name = dir.split(/[/\\]/).pop()
        syncContactsFromStore(p, {
            session: name,
            lidCachePath: `${dir}/lid-cache.json`
        })
    }
}
