/**
 * db-optimize.js — optimasi SQLite bot:
 *   1. Prune mailbox_messages — keep N pesan terbaru per thread (default 20)
 *   2. WAL checkpoint — flush WAL ke main db file (kurangi WAL size)
 *   3. VACUUM — defrag + shrink file (jalankan hanya kalo file > threshold)
 *
 * Dipanggil dari socket.js periodik (setiap X menit) + saat startup.
 * Thread-safe: pakai DatabaseSync (blocking tapi singkat).
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync, statSync } from 'node:fs'
import { logBox } from './log.js'
import { getConfig } from './session-config.js'

const DEFAULT_KEEP_PER_THREAD = 500  // default: simpan 500 pesan terbaru per thread
const VACUUM_THRESHOLD_MB = 60       // VACUUM kalo file > 60MB
const WAL_CHECKPOINT_PAGES = 1000    // checkpoint tiap ~4MB WAL

function keepPerThread() {
    const cfg = getConfig()?.ConfigBot?.Settings?.DbOptimize
    if (typeof cfg?.keepPerThread === 'number' && cfg.keepPerThread >= 0) return cfg.keepPerThread
    return DEFAULT_KEEP_PER_THREAD
}

/**
 * Prune pesan lama dari mailbox_messages.
 * Keep hanya KEEP_PER_THREAD terbaru per thread_jid.
 * Balikin jumlah row yang dihapus.
 */
export function pruneMessages(dbPath, opts = {}) {
    const keep = opts.keep ?? keepPerThread()
    if (!existsSync(dbPath)) return 0
    let deleted = 0
    let db
    try {
        db = new DatabaseSync(dbPath)
        // WAL mode: checkpoint dulu biar prune dapet semua data
        db.exec('PRAGMA wal_checkpoint(PASSIVE)')

        // Delete semua kecuali N terbaru per thread
        // Subquery: ambil message_id N terbaru per thread → delete sisanya
        const result = db.exec(`
            DELETE FROM mailbox_messages
            WHERE rowid NOT IN (
                SELECT rowid FROM mailbox_messages m2
                WHERE m2.thread_jid = mailbox_messages.thread_jid
                ORDER BY m2.timestamp_ms DESC
                LIMIT ${keep}
            )
        `)
        // hitung berapa yang kena delete (pake changes())
        const changes = db.prepare('SELECT changes() as c').get()
        deleted = changes?.c ?? 0

        // Checkpoint WAL setelah delete
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)')

        // Catatan: VACUUM tidak dijalankan live saat bot aktif karena rawan page corruption pada WAL aktif.
        // Cukup wal_checkpoint(TRUNCATE) yang membersihkan page bebas ke file.
    } catch (err) {
        logBox('DB Optimize', [`WARN prune gagal: ${err.message}`])
    } finally {
        try { db?.close() } catch {}
    }
    return deleted
}

/**
 * WAL checkpoint ringan — flush WAL ke main file.
 * Aman dipanggil sesering apapun.
 */
export function walCheckpoint(dbPath) {
    if (!existsSync(dbPath)) return
    let db
    try {
        db = new DatabaseSync(dbPath)
        db.exec('PRAGMA wal_checkpoint(PASSIVE)')
    } catch { /* skip */ } finally {
        try { db?.close() } catch {}
    }
}

/**
 * Jalankan full optimize: prune + checkpoint.
 * Dipanggil periodik dari socket.js.
 */
export async function runOptimize(dbPath) {
    const before = existsSync(dbPath) ? (statSync(dbPath).size / 1024 / 1024).toFixed(1) : '?'
    const deleted = pruneMessages(dbPath)
    const after = existsSync(dbPath) ? (statSync(dbPath).size / 1024 / 1024).toFixed(1) : '?'
    if (deleted > 0 || parseFloat(before) !== parseFloat(after)) {
        logBox('DB Optimize', [
            `mailbox_messages: -${deleted} rows`,
            `SQLite: ${before}MB → ${after}MB`
        ])
    }
}
