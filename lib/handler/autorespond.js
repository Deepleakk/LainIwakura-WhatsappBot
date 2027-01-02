/**
 * autorespond.js — balas otomatis kalau ada kata tertentu di pesan user.
 *
 * Permintaan owner (2026-12-31):
 *   • Data di `database/autorespond.json`, isi: `[{ "text": "...", "respond": "..." }]`
 *   • Deteksi dari TEKS pesan, nggak peduli huruf besar/kecil.
 *   • Tanda baca DIABAIKAN kecuali titik, koma, seru dan tanya:
 *       "assalamu'alaikum" → tetap ke-detect "assalamualaikum"
 *       "assalamu.alaikum" → TIDAK ke-detect (titiknya signifikan)
 *   • Deteksi per KATA: pola yang berisi jarak cuma cocok kalau pesan user
 *     juga memuat frasa itu (jadi "2 kata" otomatis butuh jarak di pesannya).
 *   • `respond` boleh MEDIA: sticker / video / gambar / audio / gif. Sejak
 *     Log 549 media disimpan LOKAL di `database/autorespond-media/` (tanpa
 *     upload catbox — lebih cepat & tidak tergantung host luar); entri lama
 *     yang masih berisi `media.url` tetap didukung lewat fetchBin. Gambar/
 *     video/gif bisa bawa caption → SATU pesan. Audio dan sticker nggak bisa
 *     nyimpen caption di WA → medianya dulu, teksnya nyusul (kalau ada).
 *     Teks `respond` boleh kosong kalau cuma mau kirim media (reply sticker
 *     dengan `.autorespond -text:bot`).
 *
 * Dipanggil: `lib/handler/dispatch.js`, blok `if (!isCmd)` (non-command).
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fetchBin } from '../function/fetchbin.js'
import { logError, logWarn } from './log.js'
import { tungguRespond } from './respond-delay.js'

export const PATH_AUTORESPOND = './database/autorespond.json'
export const DIR_MEDIA_AUTORESPOND = join(dirname(PATH_AUTORESPOND), 'autorespond-media')

/** Cooldown per chat (ms) biar satu orang nge-spam kata yang sama nggak dibales terus. */
const COOLDOWN_MS = 3000
const cooldown = new Map()

// ── baca / tulis ─────────────────────────────────────────────────────────────
let cache = { ts: -1, data: [] }

/** Daftar entri autorespond (cache ikut mtime file — murah, nggak baca tiap pesan). */
export function bacaAutorespond() {
    try {
        const st = statSync(PATH_AUTORESPOND)
        if (cache.data && cache.ts === st.mtimeMs) return cache.data
        const raw = JSON.parse(readFileSync(PATH_AUTORESPOND, 'utf8'))
        const list = Array.isArray(raw)
            ? raw.filter((e) => e && typeof e.text === 'string'
                && (typeof e.respond === 'string' || (e.media && typeof e.media === 'object')))
            : []
        cache = { ts: st.mtimeMs, data: list }
        return list
    } catch (err) {
        if (existsSync(PATH_AUTORESPOND)) logWarn(`⚠️ autorespond.json gagal dibaca: ${err.message}`)
        cache = { ts: -1, data: [] }
        return []
    }
}

/** Tulis seluruh daftar ke database/autorespond.json. */
export function tulisAutorespond(list) {
    mkdirSync(dirname(PATH_AUTORESPOND), { recursive: true })
    writeFileSync(PATH_AUTORESPOND, JSON.stringify(list ?? [], null, 2) + '\n', 'utf8')
    cache = { ts: -1, data: null }
    return bacaAutorespond()
}

// ── normalisasi & pencocokan ─────────────────────────────────────────────────
/**
 * Lowercase + buang semua karakter selain huruf/angka/spasi dan
 * `. , ! ?` (tanda baca yang memang signifikan), rapikan jarak.
 * "Assalamu'alaikum!" → "assalamualaikum!"
 * "assalamu.alaikum"  → "assalamu.alaikum"
 */
export function normalisasi(teks) {
    return String(teks ?? '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s.,!?]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
}

/** Buang tanda baca `.,!?` di UJUNG sebuah kata (bukan di tengah). */
const bersihkanPinggir = (kata) => kata.replace(/^[.,!?]+|[.,!?]+$/g, '')

/**
 * Cocokkan satu pesan dengan satu entri.
 * @param {string} pesan teks mentah pesan masuk
 * @param {{text:string, respond:string}} entri
 * @returns {boolean}
 */
export function cocokAutorespond(pesan, entri) {
    const pola = normalisasi(entri?.text)
    if (!pola) return false
    const isi = normalisasi(pesan)
    if (!isi) return false

    const kataPesan = isi.split(' ').map(bersihkanPinggir).filter(Boolean)
    if (!kataPesan.length) return false

    // pola berisi jarak (2 kata / frasa) → harus ada di pesan sebagai frasa
    if (pola.includes(' ')) {
        const frasa = pola.split(' ').map(bersihkanPinggir).filter(Boolean).join(' ')
        if (!frasa) return false
        return kataPesan.join(' ').includes(frasa)
    }

    // pola satu kata → harus KETEMU sebagai satu kata utuh
    const satu = bersihkanPinggir(pola)
    if (!satu) return false
    return kataPesan.includes(satu)
}

// ── media lokal ──────────────────────────────────────────────────────────────
/** Ekstensi file dari mime/jenis (biar file lokal tetap kebaca jelas). */
function ekstensiMedia(mime, jenis) {
    const m = String(mime || '').toLowerCase()
    if (m.includes('webp')) return '.webp'
    if (m.includes('png')) return '.png'
    if (m.includes('gif')) return '.gif'
    if (m.includes('jpeg') || m.includes('jpg')) return '.jpg'
    if (m.includes('mp4')) return '.mp4'
    if (m.includes('mpeg') || m.includes('mp3')) return '.mp3'
    if (m.includes('ogg') || m.includes('opus')) return '.ogg'
    if (m.includes('wav')) return '.wav'
    return ''
}

/** Nama file aman + unik di database/autorespond-media. */
function namaFileMedia(buffer, { mime = '', jenis = 'image', filename = '' } = {}) {
    const dariMime = ekstensiMedia(mime, jenis)
    const asli = extname(String(filename || '')).toLowerCase()
    const ext = dariMime
        || (/^\.[a-z0-9]{1,5}$/.test(asli) ? asli : '')
        || ({ sticker: '.webp', image: '.jpg', gif: '.gif', video: '.mp4', audio: '.ogg' })[jenis]
        || '.bin'
    const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 16)
    return `${Date.now()}-${hash}-${randomBytes(3).toString('hex')}${ext}`
}

/**
 * Simpan buffer media autorespond ke disk lokal (bukan catbox) → info file
 * relatif terhadap folder database. Return `{ jenis, file, mime, size }`.
 */
export function simpanMediaAutorespond(buffer, { jenis = 'image', mime = '', filename = '' } = {}) {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? [])
    if (!buf.length) throw new Error('buffer media kosong')
    mkdirSync(DIR_MEDIA_AUTORESPOND, { recursive: true })
    const nama = namaFileMedia(buf, { mime, jenis, filename })
    writeFileSync(join(DIR_MEDIA_AUTORESPOND, nama), buf)
    return {
        jenis,
        file: join('autorespond-media', nama).replace(/\\/g, '/'),
        mime: String(mime || ''),
        size: buf.length
    }
}

/** Path absolut file media lokal dari entri autorespond. */
export function pathMediaAutorespond(media) {
    const rel = String(media?.file ?? '').trim()
    if (!rel || rel.includes('..')) return ''
    return resolve(dirname(PATH_AUTORESPOND), rel)
}

/** Ambil Buffer media autorespond: file lokal dulu, fallback URL lama (catbox). */
async function ambilBufferMedia(media) {
    if (media?.file) {
        const p = pathMediaAutorespond(media)
        if (p && existsSync(p)) {
            const buf = readFileSync(p)
            if (buf.length) return buf
        }
        throw new Error(`file media lokal nggak ketemu: ${media.file}`)
    }
    if (typeof media?.url === 'string' && media.url) {
        return await fetchBin(media.url, { tries: 2, timeout: 60000 })
    }
    throw new Error('entri media tidak punya file maupun url')
}

// ── pengiriman respon ────────────────────────────────────────────────────────
async function kirimRespon(msg, entri) {
    // delay respond (config respondspeed) — respon chat juga wajib nunggu
    await tungguRespond()
    const teks = String(entri.respond ?? '')
    const media = entri.media && typeof entri.media === 'object' ? entri.media : null

    if (!media) {
        if (teks) await msg.reply(teks).catch(() => {})
        return
    }

    try {
        const buf = await ambilBufferMedia(media)
        const jenis = String(media.jenis || 'image')
        const kirim = async (konten) => {
            try {
                await msg.client.message.send(msg.from, konten, msg.opsiReply())
            } catch (err) {
                logError('autorespond-media', err)
                throw err
            }
        }

        // audio & stiker NGGAK bisa bawa caption di WA → media dulu, teks nyusul
        if (jenis === 'audio') {
            await kirim({ type: 'audio', media: buf, mimetype: media.mime || 'audio/mpeg' })
            if (teks) await msg.reply(teks).catch(() => {})
            return
        }
        if (jenis === 'sticker') {
            await kirim({ type: 'sticker', media: buf })
            if (teks) await msg.reply(teks).catch(() => {})
            return
        }

        // gambar / video / gif → SATU pesan: media + caption respond
        const video = jenis === 'video' || jenis === 'gif'
        await kirim({
            type: video ? 'video' : 'image',
            media: buf,
            mimetype: media.mime || (video ? 'video/mp4' : 'image/jpeg'),
            caption: teks
        })
    } catch (err) {
        logError('autorespond-media', err)
        // medianya gagal → teksnya tetap dikirim biar user nggak diem aja
        if (teks) await msg.reply(teks).catch(() => {})
    }
}

/**
 * Cek pesan MASUK (bukan command) terhadap semua entri; kalau ada yang cocok,
 * kirim responnya.
 * @returns {Promise<boolean>} true = ada yang ke-detect (pesan STOP di dispatch)
 */
export async function tanganiAutorespond(msg) {
    if (!msg || msg.isCmd || msg.fromMe) return false

    const list = bacaAutorespond()
    if (!list.length) return false

    const teks = String(msg.body ?? msg.text ?? '')
    if (!teks.trim()) return false

    const kunci = `${msg.from}`
    const terakhir = cooldown.get(kunci) || 0
    if (Date.now() - terakhir < COOLDOWN_MS) return false

    for (const entri of list) {
        if (!cocokAutorespond(teks, entri)) continue
        cooldown.set(kunci, Date.now())
        await kirimRespon(msg, entri)
        return true
    }
    return false
}

export default {
    PATH_AUTORESPOND, DIR_MEDIA_AUTORESPOND, bacaAutorespond, tulisAutorespond,
    simpanMediaAutorespond, pathMediaAutorespond,
    normalisasi, cocokAutorespond, tanganiAutorespond
}
