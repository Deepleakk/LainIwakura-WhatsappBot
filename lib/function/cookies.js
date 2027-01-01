/**
 * cookies.js — satu tempat nyari file cookies (format Netscape) buat yt-dlp
 * DAN scraper lain. Akun "tumbal" cukup satu file, dipakai bareng-bareng.
 *
 * KENAPA BUKAN DI config.json / BUKAN DI-HASH:
 *   • `config.json` disertakan `;;backupsc` — dan ZIP backup-nya DIKIRIM ke
 *     WhatsApp. Naro cookie di situ = nyebarin sesi akun tumbal ke chat.
 *   • Hash nggak mungkin: YouTube/TikTok butuh NILAI ASLI cookie-nya buat
 *     ditukar jadi sesi. Hash = cookie mati.
 *   • Enkripsi lokal cuma security theater: kunci buat dekripsi harus ada di
 *     mesin yang sama, jadi siapa pun yang bisa baca file-nya juga bisa baca
 *     kuncinya.
 *
 * Yang benar: file TERPISAH + jangan ikut backup + jangan masuk git.
 *   - taruh `cookies.txt` di folder bot (lihat urutan di bawah), atau
 *   - set env `COOKIES_TXT=/path/cookies.txt` (juga baca `YTDLP_COOKIES`).
 * File otomatis dikecualikan dari backup (lib/function/backupsc.js).
 */
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** Kandidat lokasi cookies, urut prioritas. */
export function kandidatCookies() {
    return [
        process.env.COOKIES_TXT,
        process.env.YTDLP_COOKIES,
        join(process.cwd(), 'cookies.txt'),
        join(ROOT, 'cookies.txt'),
        join(ROOT, '.ffbin', 'cookies.txt'),
        join(ROOT, 'database', 'cookies.txt'),
        join(ROOT, 'secrets', 'cookies.txt')
    ].filter(Boolean)
}

/**
 * Path cookies yang ada isinya (minimal 32 byte biar file kosong/nyasar ke-skip).
 * @returns {string|null}
 */
export function cariFileCookies() {
    for (const k of kandidatCookies()) {
        try {
            if (existsSync(k) && statSync(k).size > 32) return k
        } catch { /* lanjut */ }
    }
    return null
}

export const adaCookies = () => Boolean(cariFileCookies())

/** Nama 2 fungsi lama (biar pemanggil lama tetap jalan). */
export const cariCookies = cariFileCookies

/** Penjelasan siap kirim kalau layanan minta login/verifikasi. */
export const PESAN_COOKIES =
    'Layanan minta verifikasi/login ("Sign in to confirm you\'re not a bot").\n' +
    'Itu bukan bug bot — IP server/panelnya yang dicurigai.\n' +
    'Solusi: taruh file cookies.txt (format Netscape) di folder bot, atau set\n' +
    'env COOKIES_TXT=/path/cookies.txt. Cara ambil cookies.txt:\n' +
    '  • di komputer yang SUDAH login, pasang ekstensi browser\n' +
    '    "Get cookies.txt LOCALLY" → buka situsnya → Export → simpan cookies.txt\n' +
    '  • atau (kalau ada browser di mesin yang sama):\n' +
    '    yt-dlp --cookies-from-browser chrome\n' +
    'Pakai akun tumbal, JANGAN akun utama. Cookies kadaluarsa — export ulang\n' +
    'kalau error-nya muncul lagi.'

/** Deteksi dari pesan error bahwa layanan minta cookies. */
export function perluCookies(teks) {
    return /Sign in to confirm|not a bot|confirm you.re not a bot|login required|--cookies|LOGIN_REQUIRED/i.test(String(teks ?? ''))
}
