/**
 * antiloud.js — hapus stiker BERSUARA yang terlalu keras.
 *
 * Alur (dipanggil dari dispatch untuk pesan grup):
 *   1. grup punya `antiloud.on`?
 *   2. pesannya stiker bersuara? (`stickerMessage.audioMessage`)
 *   3. unduh audionya → ukur peak dB (ffmpeg volumedetect)
 *   4. peak > -maxDb → hapus (revoke biasa, BUKAN dmsg) + kasih tahu di grup
 *
 * Batas `maxDb` = angka positif, artinya "di atas -maxDb dBFS". Contoh
 * `-maxdesibel:3` → audio dengan peak -1.2 dB kena hapus (-1.2 > -3).
 *
 * Penalty warn ikut setelan `antiloud.warn` (`-warn:<n>`, 0 = tanpa penalty).
 * Owner & admin (kecuali `Admingetwarned: true`) dibebaskan, sama seperti
 * anti-link/anti-dmsg — aturan satu pintu.
 */
import { getGroup, isGroupAdmin } from './groupfetch.js'
import { adminProtected } from './warnstore.js'
import { cleanId } from './lid-cache.js'
import { logError } from './log.js'
import { cariStickerMessage, bukaPembungkusMedia } from '../function/sticker.js'
import { ambilAudioStiker, ukurMaxDb, ekstensiAudio } from '../function/audio-loud.js'
import { hapusPesanBiasa } from '../function/hapus-pesan.js'
import { terapkanWarnAnti, penaltyAnti } from './anti-warn.js'

/** Batas dalam dB negatif dari `maxDb` positif di config. */
export const batasDb = (maxDb) => -Math.abs(Math.trunc(Number(maxDb) || 3))

/**
 * Peak audio lewat batas? (0 dBFS = maksimum, makin negatif makin pelan)
 * @param {{maxDb:number}|null} hasil
 * @param {number} maxDb angka positif dari config
 */
export function perluHapus(hasil, maxDb) {
    if (!hasil || !Number.isFinite(hasil.maxDb)) return false
    return hasil.maxDb > batasDb(maxDb)
}

/**
 * @returns {Promise<boolean>} true = pesan ditangani (dihapus)
 */
export async function handleAntiLoud(msg) {
    if (!msg?.isGroup || msg.isCmd) return false
    const g = getGroup(msg.from)
    const setelan = g?.antiloud
    if (!setelan?.on) return false

    // DETEKSI DIPERLEBAR (owner 2026-12-16: "antiloud ga detect / ga delete"):
    // stiker bersuara datang sebagai `audioStickerMessage` (audio-nya nempel di
    // LUAR stickerMessage) atau dibungkus viewOnce/ephemeral. Jadi audionya
    // dicari di SEMUA kemungkinan, bukan cuma `stickerMessage.audioMessage`.
    const mentah = msg.message ?? msg.rawMessage ?? {}
    const dalam = bukaPembungkusMedia(mentah)
    const stiker = cariStickerMessage(msg.message) ?? cariStickerMessage(msg.rawMessage)
    const audio = ambilAudioStiker(stiker)
        ?? ambilAudioStiker(dalam)
        ?? ambilAudioStiker(mentah?.audioStickerMessage)
        ?? ambilAudioStiker(mentah?.lottieStickerMessage)
        ?? (dalam?.mimetype ? dalam : null)      // pesan terdalamnya sendiri audioMessage
        ?? null
    if (!audio) return false
    logError('[antiloud]', JSON.stringify({ ada: true, mime: audio.mimetype ?? '', detik: audio.seconds ?? null }))

    if (msg.isOwner) return false
    let isAdm = false
    try { isAdm = await isGroupAdmin(msg.client, msg.from, msg.senderLid, msg.senderBare) } catch { /* bukan admin */ }
    if (adminProtected(g, isAdm)) return false

    try {
        // BOT BUKAN ADMIN → hapus nggak bakal jalan, kabarin pelaku + admin
        const { botAdminDi, kabarBotBukanAdmin } = await import('./botadmin.js')
        if (await botAdminDi(msg.client, msg.from) === false) {
            await kabarBotBukanAdmin(msg, { judul: 'Sticker', kata: 'stiker terlalu keras' })
            return true
        }
        const bytes = await msg.client.message.downloadBytes({ audioMessage: audio })
        const hasil = await ukurMaxDb(bytes, { ekstensi: ekstensiAudio(audio) })
        if (!perluHapus(hasil, setelan.maxDb)) return false

        const dihapus = await hapusPesanBiasa(msg)
        const lid = cleanId(msg.senderLid || msg.senderBare || '')
        const w = await terapkanWarnAnti(msg, { lid, penalty: penaltyAnti(setelan.warn, 1), alasan: 'antiloud' })
        const batas = Math.abs(batasDb(setelan.maxDb))

        await msg.client.message.send(msg.from, {
            conversation:
                `🔊 stiker terlalu keras (${hasil.maxDb.toFixed(1)} dBFS · batas -${batas} dBFS)\n` +
                (lid ? `@${lid} pesannya dihapus` : 'pesannya dihapus') +
                (dihapus ? '' : ' _(hapus gagal, cek admin bot)_') +
                (w.dilewati ? '' : `\n${w.teks}`)
        })
        return true
    } catch (err) {
        logError('antiloud', err)
        return false
    }
}