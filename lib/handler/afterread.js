/**
 * afterread.js — pesan yang HILANG otomatis setelah dibaca N detik.
 *
 * Trik dari WA Web (dipakai buat status/ephemeral "after read"):
 *   extendedTextMessage.contextInfo = {
 *     expiration: 0,                       // 0 = bukan timer chat biasa
 *     ephemeralSettingTimestamp: Date.now(),
 *     disappearingMode: { initiator: 0, trigger: 1 },  // trigger 1 = after-read
 *     afterReadDuration: <detik>           // ← ini yang bikin hilang setelah dibaca
 *   }
 *
 * Catatan: penerima harus WA versi baru biar nampilin; kalau versi lama,
 * pesannya cuma jadi teks biasa (ga hilang). Server yang nentuin jadi/tidaknya.
 */

export const DEFAULT_SECONDS = 5
export const MAX_SECONDS = 3600

/** bangun proto IMessage extendedTextMessage yg bisa auto-hilang */
export function bangunPesanHilang(text, detik = DEFAULT_SECONDS) {
    const diminta = Number(detik)
    const dasar = Number.isFinite(diminta) ? diminta : DEFAULT_SECONDS
    const n = Math.max(1, Math.min(Math.floor(dasar), MAX_SECONDS))
    return {
        extendedTextMessage: {
            text: String(text ?? ''),
            previewType: 0,
            contextInfo: {
                expiration: 0,
                ephemeralSettingTimestamp: Date.now(),
                disappearingMode: { initiator: 0, trigger: 1 },
                afterReadDuration: n
            },
            inviteLinkGroupTypeV2: 0
        }
    }
}

/**
 * Parse argumen command: `[detik] teks...`
 * - `5 halo`      → {detik:5, teks:'halo'}
 * - `halo`        → {detik:default, teks:'halo'}  (token pertama bukan angka)
 * - `10`          → {detik:10, teks:''}           (teks bisa dari quoted)
 */
export function parseAfterRead(args, { fallbackText = '' } = {}) {
    const list = (Array.isArray(args) ? args : []).map((x) => String(x ?? '')).filter((x) => x !== '')
    let detik = DEFAULT_SECONDS
    let i = 0
    if (list.length && /^\d+$/.test(list[0])) {
        detik = Number(list[0])
        i = 1
    }
    let teks = list.slice(i).join(' ').trim()
    if (!teks) teks = String(fallbackText ?? '').trim()
    detik = Math.max(1, Math.min(Math.floor(detik), MAX_SECONDS))
    return { detik, teks }
}

/** kirim pesan yang hilang setelah dibaca `detik` detik */
export async function kirimPesanHilang(client, jid, text, detik = DEFAULT_SECONDS) {
    const proto = bangunPesanHilang(text, detik)
    const res = await client.message.send(jid, proto)
    return { res, detik: proto.extendedTextMessage.contextInfo.afterReadDuration }
}
