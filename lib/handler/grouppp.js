/**
 * grouppp.js — mesin ganti PP grup (IQ `w:profile:picture`).
 *
 * Protokol yang BENAR (sama kayak Baileys `updateProfilePicture` & zapo
 * `profile.setProfilePicture` — lihat zapo-js/.../builders/profile.js):
 *
 *   <iq to="s.whatsapp.net" type="set" xmlns="w:profile:picture" target="<jid grup>">
 *     <picture type="image">…byte jpeg…</picture>
 *   </iq>
 *
 * Versi pertama `setppgc` pakai xmlns `w:g2` + `to` = jid grup. Server ga
 * pernah balas IQ itu → zapo nunggu 30 dtk lalu `query timeout … after 30000ms`
 * (keluhan user: "ga upload sedikitpun"). Sekarang ikut protokol WA Web.
 *
 * Internet lambat (kasus user ~5 kbps): gambar dikompres BERTAHAP 640→480→320→256 px
 * sampai ukurannya di bawah `batasKb`, timeout IQ dinaikin (default 3 menit),
 * dan ada retry 1x. 640px q85 bisa 150 KB ≈ 4 menit di 5 kbps → makanya adaptif.
 */
import { logError } from './log.js'

/** host tujuan IQ profile (WA_DEFAULTS.HOST_DOMAIN di zapo) */
export const HOST_PP = 's.whatsapp.net'
/** batas ukuran file default (KB) — aman buat koneksi lambat, masih tajam di HP */
export const BATAS_KB = 45
/** timeout IQ default: 3 menit (default zapo cuma 30 dtk → timeout di net lambat) */
export const IQ_TIMEOUT_MS = 180000

/** urutan kompresi: [px, quality] — berhenti begitu <= batasKb */
const TANGGA = [[640, 82], [480, 76], [320, 70], [256, 65]]

/**
 * Bangun node IQ ganti PP grup.
 * @param {string} jid   jid grup (`…@g.us`)
 * @param {Buffer} jpeg  isi gambar
 * @returns {object} node zapo
 */
export function buildSetGroupPictureIq(jid, jpeg) {
    return {
        tag: 'iq',
        attrs: {
            to: HOST_PP,
            type: 'set',
            xmlns: 'w:profile:picture',
            ...(jid ? { target: jid } : {})
        },
        content: [{ tag: 'picture', attrs: { type: 'image' }, content: jpeg }]
    }
}

/**
 * Kompres gambar jadi JPEG kecil, bertahap sampai <= batasKb.
 * @param {Buffer} buffer gambar asli (format apa aja yg didukung sharp)
 * @param {number} batasKb target ukuran maksimal (KB)
 * @returns {Promise<{jpeg:Buffer, px:number, quality:number, kb:number}>}
 */
export async function compressGroupPicture(buffer, batasKb = BATAS_KB) {
    const sharp = (await import('sharp')).default
    let hasil = null
    for (const [px, quality] of TANGGA) {
        // rotate() = hormatin EXIF, biar foto HP ga miring
        const jpeg = await sharp(buffer).rotate()
            .resize(px, px, { fit: 'cover', position: 'center' })
            .jpeg({ quality, mozjpeg: true })
            .toBuffer()
        hasil = { jpeg, px, quality, kb: jpeg.length / 1024 }
        if (hasil.kb <= batasKb) return hasil
    }
    return hasil // paling kecil yg bisa (mis. 256px masih > batas)
}

/** node respons IQ error → lempar Error yg jelas */
function cekHasil(res) {
    const attrs = res?.attrs ?? {}
    if (String(attrs.type ?? '').toLowerCase() === 'error') {
        const code = attrs.code ?? '?'
        const err = new Error(`server nolak ganti PP (code ${code})`)
        err.code = code
        throw err
    }
    return res
}

/**
 * Kirim IQ ganti PP (tanpa kompres) + retry kalau timeout.
 * @returns {Promise<{response:any, attempts:number}>}
 */
export async function sendGroupPictureIq(client, jid, jpeg, opts = {}) {
    if (!jpeg?.length) throw new Error('gambar kosong')
    if (!client?.lowlevel?.query) throw new Error('client.lowlevel.query ga ada (zapo versi lama?)')
    const timeoutMs = opts.timeoutMs ?? IQ_TIMEOUT_MS
    const retries = Math.max(0, Number(opts.retries ?? 1))
    let lastErr = null
    for (let i = 0; i <= retries; i += 1) {
        try {
            // node dibangun ulang tiap attempt (id IQ baru, ga nabrak pendingQueries)
            const response = await client.lowlevel.query(buildSetGroupPictureIq(jid, jpeg), timeoutMs)
            return { response: cekHasil(response), attempts: i + 1 }
        } catch (err) {
            lastErr = err
            logError('grouppp', err)
            if (String(err?.message ?? '').toLowerCase().includes('code')) break // ditolak server: ga usah retry
        }
    }
    throw lastErr ?? new Error('ganti PP gagal')
}

/**
 * Set PP grup: kompres → kirim IQ → (retry kalau timeout).
 * @param {object} client  client zapo (butuh client.lowlevel.query)
 * @param {string} jid     jid grup
 * @param {Buffer} buffer  gambar asli
 * @param {{timeoutMs?:number, batasKb?:number, retries?:number}} opts
 * @returns {Promise<{jpeg:Buffer, px:number, quality:number, kb:number, response:any, attempts:number}>}
 */
export async function setGroupPicture(client, jid, buffer, opts = {}) {
    const kecil = await compressGroupPicture(buffer, opts.batasKb ?? BATAS_KB)
    const kirim = await sendGroupPictureIq(client, jid, kecil.jpeg, opts)
    return { ...kecil, ...kirim }
}

export default { buildSetGroupPictureIq, compressGroupPicture, sendGroupPictureIq, setGroupPicture }
