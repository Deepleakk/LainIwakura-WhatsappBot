import axios from 'axios'
import { search } from '../../lib/scraper/pixiv-search.js'
import { download } from '../../lib/scraper/pixiv-dl.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { parseQueryTotal } from '../../lib/function/query-total.js'
import { withRetry } from '../../lib/function/retry.js'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const PIXIV_HEADERS = { 'User-Agent': UA, Referer: 'https://www.pixiv.net/' }

const rand = (arr) => arr[Math.floor(Math.random() * arr.length)]
const shuffle = (arr) => {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
}
const mimetypeOf = (url) => (/\.png(\?|$)/i.test(url) ? 'image/png' : (/\.webp(\?|$)/i.test(url) ? 'image/webp' : 'image/jpeg'))

async function ambilGambarKarya(artwork) {
    try {
        const [, dl] = await download(artwork)
        const images = dl?.data?.images?.filter((i) => i.original) ?? []
        if (!images.length) return null
        const img = rand(images)
        const { data } = await axios.get(img.original, {
            headers: PIXIV_HEADERS,
            responseType: 'arraybuffer',
            timeout: 25000
        })
        const buffer = Buffer.from(data)
        if (!buffer.length) return null
        return { buffer, mimetype: mimetypeOf(img.original) }
    } catch {
        return null
    }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const raw = (msg.args?.join(' ') ?? '').trim()
        if (!raw) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const { query, total, salah } = parseQueryTotal(raw)
        if (salah === 'query') {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }
        if (salah === 'total') {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.totalSalah.join('\n'))
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const [, payload] = await search(query)
        const hasil = payload?.data ?? []
        if (!hasil.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${query}"`)
        }

        const picks = shuffle(hasil).slice(0, total)
        const gambar = (await Promise.all(picks.map((r) => ambilGambarKarya(r.artwork)))).filter(Boolean)
        if (!gambar.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.gagalAmbil[0]} "${query}"`)
        }

        const { kirimKumpulanGambar } = await import('../../lib/function/kirim-gambar.js')
        await kirimKumpulanGambar(msg, gambar, {
            caption: `🖼️ "${query}" — ${gambar.length} Gambar\nDari Pixiv.net`
        })

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('pixivsearch', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'pixivsearch', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'pixivsearch run' })
}

export async function command() {
    const data = {
        Token: 5,
        Name: ['pixivsearch'],
        Alias: ['pixiv', 'pixivs', 'pxsearch'],
        Category: ['nsfw'],
        Nsfw: true,
        Owner: false,
        Admin: false,
        Premium: true,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕡𝕚𝕩𝕚𝕧𝕤𝕖𝕒𝕣𝕔𝕙', '', '❓ Mencari Dan Mengirim Gambar Pixiv.', '❓ Contoh: ⌘ Pixiv Query|3. Total Maksimal 10'],
        totalSalah: ['⚠️ Total Harus Berupa Angka!', 'Nilai Maksimal 10.'],
        kosong: ['⚠️ Tidak Ada Hasil Untuk'],
        gagalAmbil: ['⚠️ Semua Gambar Gagal Diambil Untuk'],
        proses: ['⏳ Sedang Mengunduh Gambar Pixiv, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}