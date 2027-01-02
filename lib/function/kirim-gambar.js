/**
 * Album KUSTOM (tanpa starforge) — pakai proto yang SUDAH ADA di zapo:
 *   • `proto.Message.AlbumMessage` (expectedImageCount/VideoCount)
 *   • `proto.MessageAssociation` → `associationType: 1 (MEDIA_ALBUM)`,
 *     `parentMessageKey`, `messageIndex`
 *   • `<meta message_association_type="media_album">` dikirim lewat
 *     `sendOptions.customNodes` (zapo baru ngerti "media_poll", belum album).
 *
 * Alur: kirim PARENT `{ albumMessage: { expectedImageCount, expectedVideoCount } }`
 * → ambil key-nya → kirim tiap media sebagai `imageMessage` / `videoMessage`
 * + `messageContextInfo.messageAssociation` yang nunjuk ke parent itu.
 *
 * Sejak Log 533 album mendukung CAMPURAN gambar + video (mis. pin carousel
 * Pinterest 2 foto 2 video): jenis dideteksi dari `item.jenis` atau mimetype.
 */
import { logWarn } from '../handler/log.js'
import { buatThumbFrame } from './thumbnail.js'

const jenisItem = (g) => {
    if (g?.jenis === 'video') return 'video'
    if (g?.jenis === 'image') return 'image'
    return /^video\//i.test(String(g?.mimetype ?? '')) ? 'video' : 'image'
}

async function albumKustom(msg, items, caption) {
    const { randomBytes } = await import('node:crypto')
    const { uploadMedia, fieldMedia } = await import('./proto-media.js')

    const jumlahGambar = items.filter((g) => jenisItem(g) === 'image').length
    const jumlahVideo = items.length - jumlahGambar

    // Parent album. `messageContextInfo.messageSecret` WAJIB 32 byte acak —
    // tanpa ini server nggak nganggep rangkaian ini satu album (referensi kerja
    // dari owner, 2026-12-13).
    const induk = await msg.client.message.send(msg.from, {
        albumMessage: {
            expectedImageCount: jumlahGambar,
            expectedVideoCount: jumlahVideo
        },
        messageContextInfo: { messageSecret: randomBytes(32) }
    })
    const parentId = induk?.key?.id ?? induk?.id
    if (!parentId) throw new Error('parent album nggak balikin id')

    // TANPA `viewOnce` — opsi itu bikin gambarnya jadi sekali-lihat, bukan album.
    for (let i = 0; i < items.length; i++) {
        const g = items[i]
        const jenis = jenisItem(g)
        const mimetype = g.mimetype || (jenis === 'video' ? 'video/mp4' : 'image/jpeg')
        // Log 534: thumbnail frame pertama (ffmpeg) → preview album tidak abu-abu
        const thumb = await buatThumbFrame(g.buffer)
        const up = await uploadMedia(msg.client, g.buffer, { type: jenis, mimetype })

        let isi
        if (jenis === 'video') {
            const detik = Math.max(1, Math.round(Number(g.seconds || g.detik || 0) || 0))
            isi = fieldMedia(up, {
                mimetype,
                ...(g.seconds || g.detik ? { seconds: detik } : {}),
                ...(g.width ? { width: Number(g.width) } : {}),
                ...(g.height ? { height: Number(g.height) } : {}),
                gifPlayback: false,
                ...(thumb ? { jpegThumbnail: thumb } : {}),
                ...(i === 0 && caption ? { caption } : {})
            })
        } else {
            isi = fieldMedia(up, {
                mimetype,
                ...(g.width ? { width: Number(g.width) } : {}),
                ...(g.height ? { height: Number(g.height) } : {}),
                ...(thumb ? { jpegThumbnail: thumb } : {}),
                ...(i === 0 && caption ? { caption } : {})
            })
        }

        await msg.client.message.send(msg.from, {
            [jenis === 'video' ? 'videoMessage' : 'imageMessage']: isi,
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
 * kirim-gambar.js — kirim BANYAK media (gambar/video, boleh campur) sekaligus:
 * coba ALBUM, gagal → satu-satu.
 *
 * Kenapa ada: `pin` (pinterest) & `pixiv` kena **479 (SMAX_INVALID)** saat
 * album. Dua sebab yang kelihatan:
 *   1. `client.sendAlbum(...)` dipanggil TANPA try/catch → sekali server nolak,
 *      seluruh command gagal dan gambarnya nggak terkirim sama sekali.
 *   2. `msg.key` (quote) ikut dikirim ke sendAlbum — komentar di pinterest.js
 *      sendiri nyatet quote bisa memicu 479 di sebagian sesi.
 *
 * Jadi: album dicoba TANPA quote, dan kalau gagal → kirim satu per satu
 * (jalur yang sudah terbukti aman). User tetap dapat medianya.
 */
/**
 * @param {object} msg pesan (butuh msg.client, msg.from)
 * @param {Array<{buffer:Buffer, mimetype?:string, jenis?:'image'|'video', seconds?:number, width?:number, height?:number}>} daftar
 * @param {{ caption?: string }} [opts]
 * @returns {Promise<{ album: boolean, terkirim: number }>}
 */
export async function kirimAlbumMedia(msg, daftar, { caption = '' } = {}) {
    const media = (Array.isArray(daftar) ? daftar : [])
        .filter((g) => g?.buffer?.length)
    if (!media.length) throw new Error('nggak ada media buat dikirim')

    // ── 1) ALBUM KUSTOM (proto zapo sendiri) ───────────────────────────────
    if (media.length > 1) {
        try {
            await albumKustom(msg, media, caption)
            return { album: true, terkirim: media.length }
        } catch (err) {
            logWarn('kirim-gambar', `album kustom gagal (${err?.message ?? err}) → coba sendAlbum`)
        }
    }

    // ── 1b) ALBUM via starforge (tanpa quote!) ─────────────────────────────
    if (typeof msg.client?.sendAlbum === 'function' && media.length > 1) {
        try {
            await msg.client.sendAlbum(
                msg.from,
                media.map((g, i) => ({
                    media: g.buffer,
                    ...(i === 0 && caption ? { caption } : {})
                }))
                // sengaja TANPA argumen quote/key — itu pemicu 479
            )
            return { album: true, terkirim: media.length }
        } catch (err) {
            logWarn('kirim-gambar', `sendAlbum gagal (${err?.message ?? err}) → fallback satu-satu`)
        }
    }

    // ── 2) FALLBACK: satu per satu (tanpa quote) ───────────────────────────
    let terkirim = 0
    for (let i = 0; i < media.length; i++) {
        const g = media[i]
        const jenis = jenisItem(g)
        const thumb = await buatThumbFrame(g.buffer)
        await msg.client.message.send(msg.from, {
            type: jenis,
            media: g.buffer,
            mimetype: g.mimetype || (jenis === 'video' ? 'video/mp4' : 'image/jpeg'),
            ...(thumb ? { jpegThumbnail: thumb } : {}),
            ...(i === 0 && caption ? { caption } : {})
        })
        terkirim++
    }
    return { album: false, terkirim }
}

/** Alias lama (khusus gambar) — dipakai `pin`/pinterest & pixiv. */
export async function kirimKumpulanGambar(msg, daftar, opts = {}) {
    return kirimAlbumMedia(msg, daftar, opts)
}
