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
 *   • `respond` boleh MEDIA: sticker / video / gambar / audio / gif. Media
 *     TIDAK di-upload ke catbox dan TIDAK bikin folder/file baru — buffer
 *     medianya langsung disimpan sebagai base64 di field `respond`, plus
 *     metadata kecil `media: { jenis, mime }`. Saat ada kata yang cocok,
 *     base64 itu di-decode jadi Buffer lalu di-upload/dikirim ke WA.
 *     Entri lama yang masih berisi `media.url` (catbox) tetap didukung lewat
 *     fetchBin. Gambar/video/gif bisa bawa caption (`caption`) → SATU pesan.
 *     Audio dan sticker nggak bisa nyimpen caption di WA → medianya dulu,
 *     teksnya nyusul (kalau ada). Teks `respond` boleh kosong kalau cuma mau
 *     kirim media (reply sticker dengan `.autorespond -text:bot`).
 *
 * Pesan `fromMe` (nomor bot sendiri): pesan MANUAL dari WA primary/app TETAP
 * diproses. Yang diabaikan cuma pesan yang DIKIRIM BOT (echo command/balasan
 * otomatis) — ditandai lewat catatan message-id di `bot-sent.js`.
 *
 * Dipanggil: `lib/handler/dispatch.js`, blok `if (!isCmd)` (non-command).
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { logError, logWarn } from './log.js'
import { tungguRespond } from './respond-delay.js'
import { pesanDariBot } from './bot-sent.js'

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

// ── media (base64 di field `respond`) ────────────────────────────────────────
/** Decode buffer media dari field `respond` (base64) milik entri baru. */
function bufferDariRespond(respond) {
    const teks = String(respond ?? '').trim()
    if (!teks) return null
    // base64 valid: hanya huruf/angka/+/=/-, panjang wajar
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(teks) || teks.replace(/\s+/g, '').length < 16) return null
    try {
        const buf = Buffer.from(teks, 'base64')
        return buf.length ? buf : null
    } catch {
        return null
    }
}

/**
 * Ambil Buffer + teks caption dari entri autorespond:
 *  • entri baru: `respond` = base64 buffer media, caption (opsional) di `caption`
 *  • entri lama (media.url catbox / media.file sementara): `respond` = teks caption
 */
async function ambilMediaEntri(entri, media) {
    if (!media) return { buf: null, caption: String(entri.respond ?? '') }

    // entri lama dengan URL catbox (fetchBin di-import malas biar modul ini
    // tetap bisa dites offline tanpa axios)
    if (typeof media.url === 'string' && media.url) {
        const { fetchBin } = await import('../function/fetchbin.js')
        return {
            buf: await fetchBin(media.url, { tries: 2, timeout: 60000 }),
            caption: String(entri.respond ?? '')
        }
    }
    // entri sementara hasil Log 549 (file lokal) — masih dibaca kalau file ada
    if (media.file) {
        const rel = String(media.file).trim()
        const p = rel && !rel.includes('..') ? resolve(dirname(PATH_AUTORESPOND), rel) : ''
        if (p && existsSync(p)) {
            const buf = readFileSync(p)
            if (buf.length) return { buf, caption: String(entri.respond ?? '') }
        }
    }
    // entri baru: buffer base64 di respond
    const buf = bufferDariRespond(entri.respond)
    if (!buf) throw new Error('buffer media di field respond tidak valid/kosong')
    return { buf, caption: String(entri.caption ?? '') }
}

// ── pengiriman respon ────────────────────────────────────────────────────────
async function kirimRespon(msg, entri) {
    // delay respond (config respondspeed) — respon chat juga wajib nunggu
    await tungguRespond()
    const media = entri.media && typeof entri.media === 'object' ? entri.media : null

    if (!media) {
        const teks = String(entri.respond ?? '')
        if (teks) await msg.reply(teks).catch(() => {})
        return
    }

    let teks = String(entri.caption ?? '')
    try {
        const { buf, caption } = await ambilMediaEntri(entri, media)
        teks = caption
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
        else if (entri.caption) await msg.reply(String(entri.caption)).catch(() => {})
    }
}

/**
 * Cek pesan MASUK (bukan command) terhadap semua entri; kalau ada yang cocok,
 * kirim responnya.
 * @returns {Promise<boolean>} true = ada yang ke-detect (pesan STOP di dispatch)
 */
export async function tanganiAutorespond(msg) {
    if (!msg || msg.isCmd) return false

    // fromMe = pesan dari nomor bot sendiri. Yang di-skip cuma kiriman bot
    // (command/balasan bot, tercatat di bot-sent.js) — pesan biasa yang
    // diketik manual dari WA primary/app tetap dibalas.
    if (msg.fromMe) {
        const idPesan = msg.event?.key?.id ?? msg.key?.id
        if (msg.dariBot || pesanDariBot(idPesan)) return false
    }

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
