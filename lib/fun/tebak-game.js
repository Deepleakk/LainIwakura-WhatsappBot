/**
 * tebak-game.js — mesin bersama game tebak-tebakan (`;;tebakbendera`,
 * `;;tebakhewan`, dan game sejenis).
 *
 * Alur: kirim SOAL → daftarkan game di `game-registry` (pakai id pesan soal) →
 * pemain balas/reply jawaban → `handleGameGuess` di dispatch nyocokin →
 * benar: game ditutup + hadiah KOIN 500–2500 · salah: react ❌.
 *
 * Dipisah biar tiap command cuma nyiapin SOAL + JAWABAN (nggak ada copy-paste
 * logika timer/reward yang gampang melenceng).
 */
import { getGame, setGame, clearGame } from './game-registry.js'
import { hadiahGameAcak, tambahKoin, formatKoin } from '../function/koin.js'
import { addExp } from '../handler/lid-cache.js'
import { logError } from '../handler/log.js'

/**
 * Kata yang dianggap NYERAH (permintaan owner 2026-12-14): game jangan gantung
 * sampai timeout kalau pemainnya udah nyerah.
 */
export const KATA_NYERAH = new Set([
    'nyerah', 'menyerah', 'nyerah ah', 'udahan', 'skip', 'gak tau', 'ga tau',
    'gatau', 'ga bisa', 'gabisa', 'pass', 'surrender'
])

/** Balasan ini niatnya nyerah? */
export function adalahNyerah(teks) {
    return KATA_NYERAH.has(normalisasiJawaban(teks))
}

/** Normalisasi jawaban: huruf kecil, tanda baca → spasi, spasi rapi. */
export function normalisasiJawaban(teks) {
    return String(teks ?? '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

/**
 * Mulai satu ronde tebak-tebakan.
 * @param {object} msg pesan pemicu (butuh msg.client, msg.from)
 * @param {{ jenis:string, soal:string, jawaban:string, batasDetik?:number }} o
 * @returns {Promise<{msgId:string}>}
 */
export async function mulaiTebak(msg, { jenis, soal, jawaban, batasDetik = 60 }) {
    const kunciJawaban = normalisasiJawaban(jawaban)
    if (!kunciJawaban) throw new Error('jawaban kosong')

    // LEWAT msg.reply() supaya ikut SISTEM REPLYTYPE (owner 2026-12-16: "fun
    // masih ga ada replynya … ga pake replytype kah?"). `msg.reply()` ngebalikin
    // objek pesan terkirim, jadi id-nya tetap bisa dipakai buat nge-track game.
    let terkirim = null
    if (typeof msg.reply === 'function') {
        try { terkirim = await msg.reply(soal) } catch { terkirim = null }
    }
    let msgId = terkirim?.key?.id ?? terkirim?.id ?? null
    if (!msgId) {
        // fallback: kirim manual (tetap pakai quote) biar id pesan tetap didapat
        terkirim = await msg.client.message.send(msg.from, { conversation: soal }, { quote: msg.key })
        msgId = terkirim?.key?.id ?? terkirim?.id ?? null
    }
    if (!msgId) throw new Error('soal gagal terkirim')

    const game = {
        type: jenis,
        msgId,
        answer: kunciJawaban,
        pembuat: String(msg.senderLid || msg.senderBare || ''),
        onGuess: null,
        endTimer: null,
        timers: []
    }

    game.onGuess = async (gmsg) => {
        if (getGame(msg.from, msgId) !== game) return
        const tebakan = normalisasiJawaban(gmsg.body)
        if (!tebakan) return

        // ── NYERAH: tutup game + umumkan jawaban ──────────────────────────
        if (adalahNyerah(tebakan)) {
            // SEMUA orang di grup boleh nyerah (owner 2026-12-14: "nyerah jgn cuma
            // yang start, ngawor ente").
            clearGame(msg.from, msgId)
            await msg.client.message.send(msg.from, {
                conversation: `🏳️ nyerah · jawabannya ${jawaban}`
            }, { quote: gmsg.key }).catch(() => {})
            return
        }

        if (tebakan !== kunciJawaban) {
            await gmsg.react('❌').catch(() => {})
            return
        }

        clearGame(msg.from, msgId)
        let infoKoin = ''
        try {
            const hadiah = hadiahGameAcak()
            const idUser = gmsg.senderNumber || gmsg.senderBare || ''
            const saldo = tambahKoin(idUser, hadiah)
            if (saldo != null) infoKoin = `\n💰 koin +${formatKoin(hadiah)} · koin sekarang ${formatKoin(saldo)}`
            // EXP: semua game tebak dapat exp (owner 2026-12-15 — dulu NOL)
            const exp = addExp(idUser, 40)
            if (exp) infoKoin += `\n⭐ ${exp.levelUp ? `naik level ${exp.newLevel}!` : '+40 exp'}`
        } catch (err) { logError('tebak-game-koin', err) }

        await msg.client.message.send(msg.from, {
            conversation: `🎉 benar! jawabannya ${jawaban}${infoKoin}`
        }, { quote: gmsg.key }).catch(() => {})
    }

    game.endTimer = setTimeout(async () => {
        if (getGame(msg.from, msgId) !== game) return
        clearGame(msg.from, msgId)
        await msg.client.message.send(msg.from, {
            conversation: `⏳ waktu habis · jawabannya ${jawaban}`
        }).catch(() => {})
    }, Math.max(10, Math.trunc(batasDetik)) * 1000)

    setGame(msg.from, game)
    return { msgId }
}

/** Ambil satu item acak dari array. */
export function acak(list) {
    const arr = Array.isArray(list) ? list.filter(Boolean) : []
    if (!arr.length) return null
    return arr[Math.floor(Math.random() * arr.length)]
}

/** Samarkan nama jadi petunjuk: "komodo" → "k _ _ _ _ _" (jumlah huruf). */
export function samarkanNama(nama) {
    const kata = String(nama ?? '').trim().split(/\s+/).filter(Boolean)
    if (!kata.length) return ''
    return kata
        .map((k) => {
            const huruf = [...k]
            return [huruf[0], ...huruf.slice(1).map(() => '_')].join(' ')
        })
        .join('   ')
}