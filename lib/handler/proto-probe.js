/**
 * proto-probe.js — perekam protocolMessage yang MASUK dari WA.
 *
 * Gunanya: kalau bot gagal MENIRU sesuatu (mis. `CHAT_THEME_SETTING` = 34 tidak
 * berefek), kita butuh contoh ASLI dari klien resmi untuk dibandingkan field-per-field.
 * Caranya: admin ganti tema dari HP → WA kirim protocolMessage type 34 → modul ini
 * mencatat payload-nya ke `database/log/proto-probe.jsonl` (satu JSON per baris).
 *
 * Dipanggil dari lib/handler/message-handler.js tiap pesan masuk. Ringan: cuma
 * aktif kalau pesan itu memang `protocolMessage`. Tidak menyentuh DB user.
 *
 * Nyalakan/matikan lewat env `PROTO_PROBE=0` (default aktif).
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const FILE = join(process.cwd(), 'database', 'log', 'proto-probe.jsonl')

/** Ubah Buffer/Uint8Array jadi hex biar rapi & bisa dibandingkan. */
function rapikan(v) {
    if (v == null) return v
    if (v instanceof Uint8Array) return { __bytes: v.length, hex: Buffer.from(v).toString('hex').slice(0, 200) }
    if (Array.isArray(v)) return v.map(rapikan)
    if (typeof v === 'object') {
        const out = {}
        for (const [k, val] of Object.entries(v)) out[k] = rapikan(val)
        return out
    }
    return v
}

/**
 * Catat satu protocolMessage masuk.
 * @param {object} event  event mentah (punya key & message)
 * @param {object} msg    hasil parseMessage
 */
export function catatProtocolMasuk(event, msg) {
    if (String(process.env.PROTO_PROBE ?? '1') === '0') return
    try {
        const m = event?.message ?? msg?.message ?? msg?.rawMessage
        const pm = m?.protocolMessage
        if (!pm) return

        const baris = {
            pada: new Date().toISOString(),
            dari: event?.key?.remoteJid ?? null,
            id: event?.key?.id ?? null,
            pengirim: msg?.senderNumber ?? msg?.senderBare ?? null,
            lid: msg?.senderLid ?? null,
            tipe: pm.type ?? null,
            tipeNama: NAMA_TIPE[pm.type] ?? null,
            isi: rapikan(pm)
        }
        mkdirSync(dirname(FILE), { recursive: true })
        appendFileSync(FILE, JSON.stringify(baris) + '\n')
    } catch { /* probe tidak boleh mengganggu alur pesan */ }
}

/** Nama tipe protocol message (yang penting saja). */
const NAMA_TIPE = {
    0: 'REVOKE',
    3: 'EPHEMERAL_SETTING',
    14: 'MESSAGE_EDIT',
    25: 'STATUS_MENTION_MESSAGE',
    27: 'LIMIT_SHARING',
    34: 'CHAT_THEME_SETTING',
    36: 'MARK_AS_VERIFIED_ACTION',
    39: 'ACP2_SETTING'
}

export const PROTO_PROBE_FILE = FILE
export default { catatProtocolMasuk, PROTO_PROBE_FILE }
