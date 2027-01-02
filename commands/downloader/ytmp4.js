import { runAutoYt } from './yt.js'

// `ytmp4` — video YouTube SAJA (Log 530: pisah dari .yt). Alias `ytvideo`.
export async function command() {
    const data = {
        Token: 0,
        Name: ['ytmp4'],
        Alias: ['ytvideo'],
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
            '⌘ 𝕪𝕥𝕞𝕡𝟜',
            '',
            '❓ Mengunduh Video YouTube Saja (MP4).',
            '❓ Tambahkan 720/1080 Untuk Pilih Resolusi.',
            '📌 Contoh: <prefix>ytmp4 https://youtu.be/xxxx 720'
        ],
        proses: ['⏳ Sedang Mengunduh Video YouTube, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAutoYt(msg, helper, 'mp4') }
}
