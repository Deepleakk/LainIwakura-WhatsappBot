/**
 * taruhan.js — penampung taruhan yang NUNGGU JAWABAN user.
 *
 * Kenapa perlu: `;;tebakdadu 3` itu dua langkah —
 *   1. user: `;;tebakdadu 3`
 *   2. bot : "Silakan Masukan Jumlah Koin Taruhan (min 1000 koin)"
 *   3. user: `2000`   ← ini PESAN BIASA, bukan command
 *
 * Pesan biasa nggak masuk jalur command, jadi ditangkap di `dispatch()`
 * (blok `!isCmd`) lewat `handleTaruhan()`. Pola yang sama dipakai game-registry
 * buat nebak jawaban game.
 *
 * State-nya di MEMORI dan kedaluwarsa 5 menit — kalau bot restart, taruhan yang
 * belum dibayar ya hangus (nggak ada koin yang kepotong sebelum taruhan sah).
 */
const map = new Map() // `${chat}:${user}` → { jenis, data, onJawab, sampai }
const UMUR_MS = 5 * 60 * 1000

/** Identitas pemakai pesan (PN diutamakan, LID cadangan). */
export function idUser(msg) {
    return String(msg?.senderNumber || msg?.senderBare || msg?.senderLid || '').trim()
}

const kunci = (chat, user) => `${String(chat ?? '')}:${String(user ?? '')}`

function bersihkanKedaluwarsa() {
    const sekarang = Date.now()
    for (const [k, v] of map) {
        if (v.sampai <= sekarang) map.delete(k)
    }
}

/**
 * Pasang taruhan yang nunggu jumlah koin dari user.
 * @param {{chat:string, user:string, jenis:string, data?:object, onJawab:(jumlah:number, msg:object)=>Promise<any>}} o
 */
export function pasangTaruhan({ chat, user, jenis, data = {}, onJawab }) {
    bersihkanKedaluwarsa()
    map.set(kunci(chat, user), { jenis, data, onJawab, sampai: Date.now() + UMUR_MS })
}

export function hapusTaruhan(chat, user) {
    map.delete(kunci(chat, user))
}

export function adaTaruhan(chat, user) {
    bersihkanKedaluwarsa()
    return map.has(kunci(chat, user))
}

/** Info taruhan yang nunggu (buat diagnosa/tes). */
export function infoTaruhan(chat, user) {
    const v = map.get(kunci(chat, user))
    return v ? { jenis: v.jenis, data: v.data, sisaMs: Math.max(0, v.sampai - Date.now()) } : null
}

/**
 * Tangkap pesan biasa: kalau user itu punya taruhan nunggu dan isi pesannya
 * angka, jalankan `onJawab(jumlah, msg)`.
 * @returns {Promise<boolean>} true = pesan ini dipakai (dispatch berhenti)
 */
export async function handleTaruhan(msg) {
    const user = idUser(msg)
    if (!user) return false
    const k = kunci(msg?.from, user)
    const t = map.get(k)
    if (!t) return false
    if (t.sampai <= Date.now()) {
        map.delete(k)
        return false
    }
    const teks = String(msg?.body ?? msg?.text ?? '').trim()
    if (!teks) return false
    if (!/^\d+$/.test(teks)) return false // bukan angka → biarin jalur biasa

    const jumlah = parseInt(teks, 10)
    map.delete(k)
    try {
        await t.onJawab(jumlah, msg)
    } catch (err) {
        await msg.reply?.(`Gagal memproses taruhan: ${err.message}`).catch(() => {})
    }
    return true
}

/** Buang semua taruhan (buat tes). */
export function resetTaruhan() {
    map.clear()
}