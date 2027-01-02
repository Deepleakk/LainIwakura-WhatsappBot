import { runAutoInstagram } from './instagram.js'

// `igmp4` — video Instagram SAJA (Log 530: pisah dari .instagram). Alias `igvideo`.
export async function command() {
    const data = {
        Token: 0,
        Name: ['igmp4'],
        Alias: ['igvideo'],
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
            '⌘ 𝕚𝕘𝕞𝕡𝟜',
            '',
            '❓ Mengunduh Video Instagram Saja (MP4).',
            '📌 Contoh: <prefix>igmp4 https://www.instagram.com/reel/xxxx'
        ],
        proses: ['⏳ Sedang Mengunduh Video Instagram, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAutoInstagram(msg, helper, 'mp4') }
}
