/**
 * Album KUSTOM (tanpa starforge) — pakai proto yang SUDAH ADA di zapo:
 *   • `proto.Message.AlbumMessage` (expectedImageCount/VideoCount)
 *   • `proto.MessageAssociation` → `associationType: 1 (MEDIA_ALBUM)`,
 *     `parentMessageKey`, `messageIndex`
 *   • `<meta message_association_type="media_album">` dikirim lewat
 *     `sendOptions.customNodes` (zapo baru ngerti "media_poll", belum album).
 *
 * Alur: kirim PARENT `{ albumMessage: {...} }` → ambil key-nya → kirim tiap
 * gambar sebagai `imageMessage` + `messageContextInfo.messageAssociation`
 * yang nunjuk ke parent itu.
 */
async function albumKustom(msg, items, caption) {
    const { randomBytes } = await import('node:crypto')
    const { uploadMedia, fieldMedia } = await import('./proto-media.js')

    // Parent album. `messageContextInfo.messageSecret` WAJIB 32 byte acak —
    // tanpa ini server nggak nganggep rangkaian ini satu album (referensi kerja
    // dari owner, 2026-12-13).
    const induk = await msg.client.message.send(msg.from, {
        albumMessage: { expectedImageCount: items.length, expectedVideoCount: 0 },
        messageContextInfo: { messageSecret: randomBytes(32) }
    })
    const parentId = induk?.key?.id ?? induk?.id
    if (!parentId) throw new Error('parent album nggak balikin id')

    // TANPA `viewOnce` — opsi itu bikin gambarnya jadi sekali-lihat, bukan album.
    for (let i = 0; i < items.length; i++) {
        const g = items[i]
        const mimetype = g.mimetype || 'image/jpeg'
        const up = await uploadMedia(msg.client, g.buffer, { type: 'image', mimetype })
        const isi = fieldMedia(up, {
            mimetype,
            ...(i === 0 && caption ? { caption } : {})
        })
        await msg.client.message.send(msg.from, {
            imageMessage: isi,
            messageContextInfo: {
                messageAssociation: {
                    associationType: 1, // MEDIA_ALBUM
                    parentMessageKey: { remoteJid: msg.from, fromMe: true, id: parentId },
                    messageIndex: i
                }
            }
        })
    }
}

/**
 * kirim-gambar.js — kirim BANYAK gambar sekaligus: coba ALBUM, gagal → satu-satu.
 *
 * Kenapa ada: `pin` (pinterest) & `pixiv` kena **479 (SMAX_INVALID)** saat
 * album. Dua sebab yang kelihatan:
 *   1. `client.sendAlbum(...)` dipanggil TANPA try/catch → sekali server nolak,
 *      seluruh command gagal dan gambarnya nggak terkirim sama sekali.
 *   2. `msg.key` (quote) ikut dikirim ke sendAlbum — komentar di pinterest.js
 *      sendiri nyatet quote bisa memicu 479 di sebagian sesi.
 *
 * Jadi: album dicoba TANPA quote, dan kalau gagal → kirim satu per satu
 * (jalur yang sudah terbukti aman). User tetap dapat gambarnya.
 */
import { logWarn } from '../handler/log.js'

/**
 * @param {object} msg pesan (butuh msg.client, msg.from)
 * @param {Array<{buffer:Buffer, mimetype?:string}>} daftar
 * @param {{ caption?: string }} [opts]
 * @returns {Promise<{ album: boolean, terkirim: number }>}
 */
export async function kirimKumpulanGambar(msg, daftar, { caption = '' } = {}) {
    const gambar = (Array.isArray(daftar) ? daftar : [])
        .filter((g) => g?.buffer?.length)
    if (!gambar.length) throw new Error('nggak ada gambar buat dikirim')

    // ── 1) ALBUM KUSTOM (proto zapo sendiri) ───────────────────────────────
    if (gambar.length > 1) {
        try {
            await albumKustom(msg, gambar, caption)
            return { album: true, terkirim: gambar.length }
        } catch (err) {
            logWarn('kirim-gambar', `album kustom gagal (${err?.message ?? err}) → coba sendAlbum`)
        }
    }

    // ── 1b) ALBUM via starforge (tanpa quote!) ─────────────────────────────
    if (typeof msg.client?.sendAlbum === 'function' && gambar.length > 1) {
        try {
            await msg.client.sendAlbum(
                msg.from,
                gambar.map((g, i) => ({
                    media: g.buffer,
                    ...(i === 0 && caption ? { caption } : {})
                }))
                // sengaja TANPA argumen quote/key — itu pemicu 479
            )
            return { album: true, terkirim: gambar.length }
        } catch (err) {
            logWarn('kirim-gambar', `sendAlbum gagal (${err?.message ?? err}) → fallback satu-satu`)
        }
    }

    // ── 2) FALLBACK: satu per satu (tanpa quote) ───────────────────────────
    let terkirim = 0
    for (let i = 0; i < gambar.length; i++) {
        const g = gambar[i]
        await msg.client.message.send(msg.from, {
            type: 'image',
            media: g.buffer,
            mimetype: g.mimetype || 'image/jpeg',
            ...(i === 0 && caption ? { caption } : {})
        })
        terkirim++
    }
    return { album: false, terkirim }
}