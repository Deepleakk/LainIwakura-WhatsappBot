/**
 * ack-diag.js — pencatat NEGATIVE ACK dari server (bukti pesan ditolak).
 *
 * zapo menelan ack error: `publishNode` cuma melempar error untuk nack yang
 * retryable, sisanya jadi error tak jelas di caller. Patch
 * PATCH-ZAPO-ACK-DIAG manggil `globalThis.__LAINIWAKURA_ACK(...)` setiap nack,
 * jadi bot bisa lihat KODE server-nya (463/479/dll) beserta target pesan.
 *
 *  463 MessageAccountRestriction → 1:1 tanpa tctoken / akun dibatasi
 *  479 SMAX_INVALID             → stanza ditolak (sesi device stale, dll)
 */
import { logError, logBox } from './log.js'

export const ARTIK_ACK = {
    401: 'Unauthorized — sesi tidak valid',
    403: 'Forbidden — akun dibatasi/diblokir',
    404: 'Not found',
    406: 'Not acceptable (payload ditolak)',
    408: 'Request timeout',
    429: 'Rate limit',
    463: 'MessageAccountRestriction — 1:1 tanpa tctoken / akun dibatasi (chat baru diblokir)',
    479: 'SMAX_INVALID — stanza ditolak (sesi device stale / format salah)',
    500: 'Server error',
    503: 'Service unavailable'
}

const stats = new Map()          // kode → jumlah
const targetTerakhir = []        // { kode, jid, id, waktu } maks 20
let totalNack = 0

/** pasang hook global yang dipanggil patch zapo */
export function pasangAckHook() {
    if (globalThis.__LAINIWAKURA_ACK_PASANG) return false
    globalThis.__LAINIWAKURA_ACK_PASANG = true
    globalThis.__LAINIWAKURA_ACK = ({ ackNode, to = '', type = '', id = '', retryable = false } = {}) => {
        try {
            const kode = Number(ackNode?.attrs?.error ?? 0) || 0
            const jenis = String(ackNode?.attrs?.type ?? ackNode?.tag ?? '')
            totalNack++
            stats.set(kode, (stats.get(kode) ?? 0) + 1)
            targetTerakhir.push({ kode, jid: String(to), id: String(id), waktu: Date.now() })
            if (targetTerakhir.length > 20) targetTerakhir.shift()

            const arti = ARTIK_ACK[kode] ?? `kode ${kode} (belum dipetakan)`
            logBox('AckError', [
                `❌ NEGATIVE ACK ${kode} — ${arti}`,
                `Target: ${to || '-'} · tipe: ${type || '-'} · id: ${id || '-'}${retryable ? ' · retryable' : ''}`
            ])
            // simpan ke log error live juga (tanpa stack — biar baris log bersih)
            const ringkas = `target=${to || '-'} type=${type || '-'} id=${id || '-'} retryable=${retryable}`
            const err = new Error(ringkas)
            err.stack = ringkas
            logError(`ack ${kode}`, err)
        } catch { /* diagnosa ga boleh ganggu kirim */ }
    }
    return true
}

/** ringkasan buat command */
export function ringkasanAck() {
    if (!totalNack) return { total: 0, perKode: [], terakhir: [] }
    const perKode = [...stats.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([kode, n]) => ({ kode, n, arti: ARTIK_ACK[kode] ?? 'belum dipetakan' }))
    return { total: totalNack, perKode, terakhir: [...targetTerakhir].reverse() }
}
