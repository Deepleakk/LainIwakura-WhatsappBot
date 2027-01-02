import { spawn } from 'node:child_process'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { withRetry } from '../../lib/function/retry.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { dl as pinterestDl } from '../../lib/scraper/pinterest-dl.js'

// `pindl` — download pin Pinterest by URL (gambar / video) — Log 530:
// dipisah dari `.pinterest` (yang khusus search). Sumber: PinResource API.
// Mendukung pin gambar, pin video, Idea Pin (story_pin_data.pages[]) yang
// videonya cuma tersedia HLS `.m3u8` → diunduh + di-mux ke MP4 lewat ffmpeg,
// dan pin carousel / multi-media (carousel_data.carousel_slots[]) → semua
// media dikirim sebagai ALBUM MESSAGE campuran gambar+video (Log 533).
const isUrl = (u) => /^https?:\/\/([\w-]+\.)*(pinterest\.[a-z.]+|pin\.it)\//i.test(String(u ?? ''))
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const MAX_MEDIA = 10

function buatCaption(d, url) {
    return captionDownloader('Pinterest', [
        ['Title', String(d?.title || 'Pinterest').trim().slice(0, 120)],
        ['Author', d?.author ? `@${d.author}` : '-'],
        ['Duration', d?.duration ? `${d.duration} Seconds` : '-'],
        ['Url', url]
    ])
}

/** Unduh HLS (.m3u8) → remux MP4 lewat ffmpeg (video copy, audio AAC biar aman di WA). */
async function unduhHls(url) {
    const { ffmpegPath } = await import('../../lib/function/ffmpeg-setup.js')
    const bin = ffmpegPath || 'ffmpeg'
    return await new Promise((resolve, reject) => {
        const anak = spawn(bin, [
            '-hide_banner', '-nostdin', '-loglevel', 'error',
            '-user_agent', UA,
            '-i', url,
            '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k',
            '-movflags', 'frag_keyframe+empty_moov',
            '-f', 'mp4', 'pipe:1'
        ], { stdio: ['ignore', 'pipe', 'pipe'] })

        const keluar = []
        const galat = []
        const waktu = setTimeout(() => {
            try { anak.kill('SIGKILL') } catch {}
            reject(new Error('ffmpeg HLS timeout'))
        }, 180_000)

        anak.stdout.on('data', (d) => keluar.push(d))
        anak.stderr.on('data', (d) => galat.push(d))
        anak.on('error', (err) => {
            clearTimeout(waktu)
            reject(err)
        })
        anak.on('close', (kode) => {
            clearTimeout(waktu)
            const out = Buffer.concat(keluar)
            if (kode !== 0 || !out.length) {
                const pesan = Buffer.concat(galat).toString('utf8').trim().split('\n').slice(-2).join(' | ').slice(0, 200)
                return reject(new Error(`ffmpeg HLS gagal (${kode}): ${pesan || 'tanpa pesan'}`))
            }
            resolve(out)
        })
    })
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const url = (msg.args ?? []).find((a) => /^https?:\/\//i.test(a)) ?? ''
        if (!isUrl(url)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const [head, body] = await withRetry(() => pinterestDl(url), { delayMs: 1000, label: 'pindl info' })
        const d = body?.data
        if (head?.status !== 200 || !d) {
            throw new Error(head?.response || 'pin tidak ditemukan, link privat atau Pinterest menolak')
        }

        const daftar = Array.isArray(d.media) && d.media.length
            ? d.media
            : (d.video ? [{ type: 'video', url: d.video, hls: d.hls }] : (d.image ? [{ type: 'image', url: d.image }] : []))
        if (!daftar.length) throw new Error('pin tidak punya media yang bisa diunduh')

        const caption = buatCaption(d, url)
        const hasil = []

        // Unduh SEMUA media dulu (maks MAX_MEDIA) → baru dikirim sekaligus:
        // >1 media = ALBUM CAMPURAN gambar+video (`kirimAlbumMedia`), 1 media =
        // kirim biasa dengan quote command (Log 533).
        for (const m of daftar.slice(0, MAX_MEDIA)) {
            const jenis = m.type === 'video' ? 'video' : 'image'
            let buf = null
            try {
                if (jenis === 'video') {
                    const pakaiHls = m.hls || /\.m3u8(\?|$)/i.test(m.url)
                    buf = pakaiHls
                        ? await unduhHls(m.url)
                        : await withRetry(() => fetchBin(m.url, { referer: 'https://www.pinterest.com/', timeout: 180000 }), { delayMs: 1500, label: 'pindl video' })
                } else {
                    buf = await withRetry(() => fetchBin(m.url, { referer: 'https://www.pinterest.com/', timeout: 120000 }), { delayMs: 1500, label: 'pindl gambar' })
                }
            } catch (err) {
                if (debugAktif()) logError('pindl unduh media', err)
                continue
            }
            if (!buf?.length) continue

            const mimetype = jenis === 'video'
                ? 'video/mp4'
                : (/\.png(\?|$)/i.test(m.url) ? 'image/png' : (/\.webp(\?|$)/i.test(m.url) ? 'image/webp' : 'image/jpeg'))
            hasil.push({
                buffer: buf,
                jenis,
                mimetype,
                ...(jenis === 'video' ? {
                    seconds: m.duration || undefined,
                    width: m.width || undefined,
                    height: m.height || undefined
                } : {
                    width: m.width || undefined,
                    height: m.height || undefined
                })
            })
        }

        if (!hasil.length) throw new Error('semua media gagal diunduh')

        if (hasil.length === 1) {
            const g = hasil[0]
            await msg.client.message.send(msg.from, {
                type: g.jenis,
                media: g.buffer,
                mimetype: g.mimetype,
                caption
            }, msg.opsiReply())
        } else {
            const { kirimAlbumMedia } = await import('../../lib/function/kirim-gambar.js')
            await kirimAlbumMedia(msg, hasil, { caption })
        }
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('pindl', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'pindl', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['pindl'],
        Alias: ['pinterestdl'],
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
            '⌘ 𝕡𝕚𝕟𝕕𝕝',
            '',
            '❓ Mengunduh Gambar Atau Video Dari Link Pin Pinterest.',
            '📌 Contoh: <prefix>pindl https://www.pinterest.com/pin/123456789/'
        ],
        proses: ['⏳ Sedang Mengunduh Media Pinterest, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => withRetry(() => run(msg, helper), { delayMs: 1200, label: 'pindl run' }) }
}
