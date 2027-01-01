/**
 * sticker-pack.js — helper STICKER PACK (satu sumber).
 *
 * Dua masalah nyata yang diselesaikan di sini:
 *
 * 1. `.spackwm` kena nack **479 (SMAX_INVALID)**. Sebabnya: payload pack dikirim
 *    ULANG dengan `{ ...pack }` mentah dari pesan masuk — ikut kebawa
 *    `contextInfo` LAMA (bentrok dengan quoted baru) + sisa field internal.
 *    `bersihkanPack()` buang field yang bukan bagian pack.
 *
 * 2. `-packprem` (ubah 1 pack jadi premium). Builder `zapo-js`
 *    (`toStickerPackProtoStickers`) TIDAK meneruskan field `premium`, jadi pack
 *    premium harus disusun dari `stickerPackMessage` yang sudah ada:
 *    `tandaiPremium()` nulis `premium: 1` ke SETIAP item `stickers[]`.
 *
 * Catatan zapo (terverifikasi): `resolveMediaPayload()` BELUM mengenali
 * `stickerPackMessage`, jadi `client.message.downloadBytes({ stickerPackMessage })`
 * tidak jalan. Untuk unduh isi pack pakai
 * `client.mediaTransfer.downloadAndDecrypt({ mediaType: 'sticker-pack' | 'thumbnail-sticker-pack', ... })`.
 */

/** Field yang memang bagian dari StickerPackMessage (kecuali `stickers`). */
const FIELD_PACK = [
    'stickerPackId', 'name', 'publisher', 'stickers',
    'fileLength', 'fileSha256', 'fileEncSha256', 'mediaKey', 'directPath',
    'caption', 'packDescription', 'mediaKeyTimestamp', 'trayIconFileName',
    'thumbnailDirectPath', 'thumbnailSha256', 'thumbnailEncSha256',
    'thumbnailHeight', 'thumbnailWidth', 'imageDataHash',
    'stickerPackSize', 'stickerPackOrigin'
]

/**
 * Bersihin pack dari pesan masuk: buang `contextInfo` lama (biang 479), field
 * internal (`$unknowns`, apa pun yang diawali `_`), dan apa pun yang bukan field
 * proto pack. `stickers` disalin dangkal per item.
 */
export function bersihkanPack(pack) {
    if (!pack || typeof pack !== 'object') return null
    const bersih = {}
    for (const k of FIELD_PACK) {
        if (pack[k] !== undefined && pack[k] !== null) bersih[k] = pack[k]
    }
    bersih.stickers = Array.isArray(pack.stickers)
        ? pack.stickers.map((s) => {
            if (!s || typeof s !== 'object') return s
            const item = {}
            for (const [k, v] of Object.entries(s)) {
                if (k.startsWith('_') || k === '$unknowns') continue
                item[k] = v
            }
            return item
        })
        : []
    // `contextInfo` SENGAJA tidak disalin: quoted baru dipasang msg.opsiReply()
    return bersih
}

/**
 * Tandai SEMUA stiker di pack sebagai premium (`premium: 1`).
 * Objek asli TIDAK diubah (balik objek baru) dan `contextInfo` tetap dibuang.
 */
export const STICKER_PACK_ORIGIN = { FIRST_PARTY: 0, THIRD_PARTY: 1, USER_CREATED: 2 }

export function tandaiPremium(pack, nilai = 1) {
    const dasar = bersihkanPack(pack)
    if (!dasar) return null
    return {
        ...dasar,
        // BUKTI PROTO (WAProto.proto, `StickerPackMessage.Sticker`): field yang
        // ada cuma fileName/isAnimated/emojis/accessibilityLabel/isLottie/mimetype.
        // **TIDAK ADA field `premium`** — jadi `premium: 1` di tiap stiker SELALU
        // dibuang protobuf, itu sebabnya `-packprem` nggak pernah ngefek.
        // Yang beneran dibaca WA ada di level PACK: `stickerPackOrigin`.
        // FIRST_PARTY (0) = pack dari WhatsApp sendiri → tampil premium/first-party.
        stickerPackOrigin: STICKER_PACK_ORIGIN.FIRST_PARTY,
        stickers: dasar.stickers.map((s) => {
            if (!s || typeof s !== 'object') return s
            // field `premium` tetap ditulis (harmless) buat kompatibilitas,
            // tapi yang ngefek: stiker harus punya field yang DIKENAL proto.
            return {
                mimetype: 'image/webp',
                // payload pack ASLI dari device owner pakai emojis: [''] (bukan [])
                emojis: [''],
                ...s,
                premium: nilai
            }
        })
    }
}

/** Cari `stickerPackMessage` di dalam Message (quoted / raw), termasuk terbungkus. */
export function cariStickerPack(pesan, kedalaman = 0) {
    if (!pesan || typeof pesan !== 'object' || kedalaman > 4) return null
    if (pesan.stickerPackMessage) return pesan.stickerPackMessage
    const dalam = pesan.viewOnceMessage?.message
        ?? pesan.viewOnceMessageV2?.message
        ?? pesan.ephemeralMessage?.message
        ?? pesan.documentWithCaptionMessage?.message
        ?? null
    return dalam ? cariStickerPack(dalam, kedalaman + 1) : null
}

/** Ringkas buat balasan/ log: jumlah stiker + yang sudah premium. */
export function ringkasPack(pack) {
    const daftar = Array.isArray(pack?.stickers) ? pack.stickers : []
    return {
        nama: pack?.name ?? '',
        publisher: pack?.publisher ?? '',
        jumlah: daftar.length,
        premium: daftar.filter((s) => Number(s?.premium) > 0).length
    }
}

/**
 * REWRAP (bungkus ulang) sticker pack — permintaan owner 2026-12-15.
 *
 * Kenapa: field `premium` nggak ada di proto, jadi "tandai premium" nggak pernah
 * ngefek. Sekarang: pack dibongkar → tiap .webp diambil SATU-SATU → disusun
 * ulang jadi **pack BARU** (stickerPackId + media + tray icon baru).
 */
export async function rewrapPack(client, pack, { nama, publisher } = {}) {
    const { bacaZip } = await import('./zip-mini.js')
    const { createHash, randomBytes } = await import('node:crypto')

    const zip = await client.message.downloadBytes({ stickerPackMessage: pack })
    if (!zip?.length) throw new Error('file pack nggak kebaca dari server')

    const entries = bacaZip(zip)
    const webp = entries.filter((e) => /\.webp$/i.test(e.nama) && e.data?.length)
    if (!webp.length) throw new Error('isi pack nggak ada .webp-nya')

    const lama = new Map((pack?.stickers ?? []).map((s) => [String(s.fileName ?? ''), s]))

    let tray = null
    try {
        const sharp = (await import('sharp')).default
        tray = await sharp(webp[0].data).resize(252, 252, { fit: 'cover' }).png().toBuffer()
    } catch { /* tanpa tray juga jalan */ }

    const stickerPackId = createHash('sha256')
        .update(Buffer.concat([Buffer.from(zip), randomBytes(8)]))
        .digest('hex')
        .slice(0, 32)
        .toUpperCase()

    return {
        type: 'sticker-pack',
        stickerPackId,
        name: String(nama ?? pack?.name ?? 'Pack'),
        publisher: String(publisher ?? pack?.publisher ?? ''),
        stickers: webp.map((e) => {
            const ls = lama.get(e.nama) ?? {}
            return {
                media: e.data,
                fileName: e.nama,
                emojis: Array.isArray(ls.emojis) && ls.emojis.length ? ls.emojis : [''],
                isAnimated: !!ls.isAnimated,
                isLottie: !!ls.isLottie,
                mimetype: 'image/webp'
            }
        }),
        ...(tray ? { trayIcon: { media: tray, fileName: 'tray.png' }, coverThumbnail: tray } : {})
    }
}
