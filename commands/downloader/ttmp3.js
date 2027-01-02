import { runAutoTiktok } from './tiktok.js'

// `ttmp3` — audio TikTok SAJA (Log 530: pisah dari .tiktok). Alias `ttaudio`.
export async function command() {
    const data = {
        Token: 0,
        Name: ['ttmp3'],
        Alias: ['ttaudio'],
        Category: ['downloader'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕥𝕥𝕞𝕡𝟛',
            '',
            '❓ Mengunduh Audio (MP3) TikTok Saja.',
            '📌 Contoh: <prefix>ttmp3 https://vt.tiktok.com/xxxx'
        ],
        proses: ['⏳ Sedang Mengunduh Audio TikTok, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAutoTiktok(msg, helper, 'mp3') }
}
