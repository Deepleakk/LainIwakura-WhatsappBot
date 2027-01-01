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
 *   • `respond` boleh MEDIA: sticker / video / gambar / audio / gif. Medianya
 *     udah di-upload ke catbox waktu command-nya diset, tinggal URL-nya yang
 *     disimpan. Gambar/video/gif bisa bawa caption → SATU pesan. Audio dan
 *     sticker nggak bisa nyimpen caption di WA → medianya dulu, teksnya nyusul.
 *
 * Dipanggil: `lib/handler/dispatch.js`, blok `if (!isCmd)` (non-command).
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fetchBin } from '../function/fetchbin.js'
import { logError, logWarn } from './log.js'
import { tungguRespond } from './respond-delay.js'

export const PATH_AUTORESPOND = './database/autorespond.json'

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
            ? raw.filter((e) => e && typeof e.text === 'string' && typeof e.respond === 'string')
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

// ── pengiriman respon ────────────────────────────────────────────────────────
async function kirimRespon(msg, entri) {
    // delay respond (config respondspeed) — respon chat juga wajib nunggu
    await tungguRespond()
    const teks = String(entri.respond ?? '')
    const media = entri.media && typeof entri.media.url === 'string' ? entri.media : null

    if (!media?.url) {
        if (teks) await msg.reply(teks).catch(() => {})
        return
    }

    try {
        const buf = await fetchBin(media.url, { tries: 2, timeout: 60000 })
        const jenis = String(media.jenis || 'image')

        // audio & stiker NGGAK bisa bawa caption di WA → media dulu, teks nyusul
        if (jenis === 'audio') {
            await msg.client.message.send(msg.from, {
                type: 'audio',
                media: buf,
                mimetype: media.mime || 'audio/mpeg'
            }, msg.opsiReply()).catch(() => {})
            if (teks) await msg.reply(teks).catch(() => {})
            return
        }
        if (jenis === 'sticker') {
            await msg.client.message.send(msg.from, {
                type: 'sticker',
                media: buf
            }, msg.opsiReply()).catch(() => {})
            if (teks) await msg.reply(teks).catch(() => {})
            return
        }

        // gambar / video / gif → SATU pesan: media + caption respond
        const video = jenis === 'video' || jenis === 'gif'
        await msg.client.message.send(msg.from, {
            type: video ? 'video' : 'image',
            media: buf,
            mimetype: media.mime || (video ? 'video/mp4' : 'image/jpeg'),
            caption: teks
        }, msg.opsiReply()).catch(() => {})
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
    PATH_AUTORESPOND, bacaAutorespond, tulisAutorespond,
    normalisasi, cocokAutorespond, tanganiAutorespond
}
