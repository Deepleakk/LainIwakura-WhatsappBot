import { runAutoTiktok } from './tiktok.js'

// `ttmp4` — video/foto TikTok SAJA (Log 530: pisah dari .tiktok). Alias `ttvideo`.
export async function command() {
    const data = {
        Token: 0,
        Name: ['ttmp4'],
        Alias: ['ttvideo'],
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
            '⌘ 𝕥𝕥𝕞𝕡𝟜',
            '',
            '❓ Mengunduh Video Atau Foto TikTok Saja.',
            '📌 Contoh: <prefix>ttmp4 https://vt.tiktok.com/xxxx'
        ],
        proses: ['⏳ Sedang Mengunduh Video TikTok, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAutoTiktok(msg, helper, 'mp4') }
}
