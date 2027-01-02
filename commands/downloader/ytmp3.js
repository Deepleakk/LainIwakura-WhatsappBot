import { runAutoYt } from './yt.js'

// `ytmp3` — audio YouTube SAJA (Log 530: pisah dari .yt). Alias `ytaudio`.
export async function command() {
    const data = {
        Token: 0,
        Name: ['ytmp3'],
        Alias: ['ytaudio'],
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
            '⌘ 𝕪𝕥𝕞𝕡𝟛',
            '',
            '❓ Mengunduh Audio (MP3) YouTube Saja.',
            '📌 Contoh: <prefix>ytmp3 https://youtu.be/xxxx'
        ],
        proses: ['⏳ Sedang Mengunduh Audio YouTube, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAutoYt(msg, helper, 'mp3') }
}
