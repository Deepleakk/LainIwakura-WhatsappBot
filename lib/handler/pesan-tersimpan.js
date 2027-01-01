/**
 * pesan-tersimpan.js — ambil ulang pesan yang tersimpan di state.sqlite
 * (mailbox_messages) berdasarkan message_id.
 *
 * Dipakai shortcut reactcmd: event reactionMessage cuma bawa `key` pesan target
 * (id + pengirim), isi pesannya tidak ikut. Supaya command yang dijalankan lewat
 * reaction bisa membaca/mengunduh pesan target seperti reply biasa, isi target
 * dicari di database.
 */
import Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { getConfig, getConfigPath } from './session-config.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

function resolveDbPath() {
    const cfgPath = getConfigPath() || ''
    const sid = getConfig()?.ConfigBot?.Bot?.sessionId
    if (cfgPath.includes('/jadibot/') && sid) {
        const jdb = join(__dirname, `../../jadibot/${sid}/state.sqlite`)
        if (existsSync(jdb)) return jdb
    }
    if (existsSync(join(__dirname, '../../.auth/state.sqlite'))) {
        return join(__dirname, '../../.auth/state.sqlite')
    }
    return existsSync(join(process.cwd(), '.auth/state.sqlite'))
        ? join(process.cwd(), '.auth/state.sqlite')
        : join(__dirname, '../../.auth/state.sqlite')
}

/**
 * Cari baris pesan berdasarkan id.
 * @param {string} id message_id WA
 * @param {{ thread?: string[] }} [opts] urutan thread_jid yang dicoba dulu
 * @returns {{message_id:string, thread_jid:string, sender_jid:string, from_me:number, timestamp_ms:number, message_bytes:Buffer}|null}
 */
export function cariPesanTersimpan(id, { thread = [] } = {}) {
    if (!id) return null
    const dbPath = resolveDbPath()
    if (!existsSync(dbPath)) return null
    let db = null
    try {
        db = new Database(dbPath, { readonly: true })
        const sql = 'SELECT message_id, thread_jid, sender_jid, from_me, timestamp_ms, message_bytes FROM mailbox_messages WHERE message_id = ? AND thread_jid = ? LIMIT 1'
        const cariThread = db.prepare(sql)
        const sudah = new Set()
        for (const t of thread) {
            if (!t || sudah.has(t)) continue
            sudah.add(t)
            const row = cariThread.get(id, t)
            if (row?.message_bytes?.length) return row
        }
        // Fallback lintas thread (mis. id pesan dari chat lain / status yang thread-nya beda)
        const row = db.prepare(
            'SELECT message_id, thread_jid, sender_jid, from_me, timestamp_ms, message_bytes FROM mailbox_messages WHERE message_id = ? LIMIT 1'
        ).get(id)
        return row?.message_bytes?.length ? row : null
    } catch {
        return null
    } finally {
        try { db?.close() } catch {}
    }
}
