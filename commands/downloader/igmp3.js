import { runAutoInstagram } from './instagram.js'

// `igmp3` — audio Instagram SAJA (Log 530: pisah dari .instagram). Alias `igaudio`.
export async function command() {
    const data = {
        Token: 0,
        Name: ['igmp3'],
        Alias: ['igaudio'],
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
            '⌘ 𝕚𝕘𝕞𝕡𝟛',
            '',
            '❓ Mengunduh Audio (MP3) Instagram Saja.',
            '📌 Contoh: <prefix>igmp3 https://www.instagram.com/reel/xxxx'
        ],
        proses: ['⏳ Sedang Mengunduh Audio Instagram, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAutoInstagram(msg, helper, 'mp3') }
}
