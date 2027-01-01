import axios from 'axios'
import { search as pinSearch } from '../../lib/scraper/pinterest-search.js'
import { getStickerDefaults } from '../../lib/function/sticker.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'

const shuffle = (arr) => {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
}

const fetchBin = async (url) => {
    try {
        const { data } = await axios.get(url, { responseType: 'arraybuffer', timeout: 25000 })
        return Buffer.from(data)
    } catch {
        return null
    }
}

function parseArgs(raw) {
    let query = ''
    let total = 5
    let cropDim = null
    let authorName = null
    let packName = null

    if (!raw) return { query, total, cropDim, authorName, packName }

    const segments = raw.split('|').map((s) => s.trim())
    if (segments[0]) query = segments[0]
    if (segments[1] && /^\d+$/.test(segments[1])) {
        total = Math.min(Math.max(parseInt(segments[1]), 1), 100)
    }

    for (let i = 2; i < segments.length; i++) {
        const seg = segments[i]
        if (!seg) continue
        if (/^crop(\s+\d+x\d+)?$/i.test(seg)) {
            const dimMatch = seg.match(/(\d+)x(\d+)/i)
            if (dimMatch) cropDim = { w: parseInt(dimMatch[1]), h: parseInt(dimMatch[2]) }
            else cropDim = { w: 512, h: 512 }
            continue
        }
        if (!authorName) authorName = seg
        else if (!packName) packName = seg
    }

    return { query, total, cropDim, authorName, packName }
}

async function kumpulkanPin(query, total) {
    let allPins = []
    let page = 1
    const MAX_PAGES = 10

    while (allPins.length < total && page <= MAX_PAGES) {
        const [, payload] = await pinSearch(query, page)
        const pins = payload?.data ?? []
        if (!pins.length) break
        allPins = allPins.concat(pins)
        page++
        if (pins.length < 17) break
    }
    return allPins
}

async function buatStiker(picks, { packName, authorName, cropDim }) {
    const { Sticker, StickerTypes } = await import('wa-sticker-formatter')
    const sources = []
    let failed = 0

    for (const pin of picks) {
        if (!pin.image) continue
        try {
            let buf = await fetchBin(pin.image)
            if (!buf || !buf.length) {
                failed++
                continue
            }

            if (cropDim) {
                buf = await jalankanSharp('sharp.png', {
                    buffer: buf,
                    width: cropDim.w,
                    height: cropDim.h,
                    fit: 'cover'
                })
            }

            const sticker = new Sticker(buf, {
                pack: packName,
                author: authorName,
                type: cropDim ? StickerTypes.CROPPED : StickerTypes.FULL,
                quality: 80
            })
            const stickerBuf = await sticker.toBuffer()
            if (stickerBuf && stickerBuf.length) sources.push(stickerBuf)
            else failed++
        } catch {
            failed++
        }
    }
    return { sources, failed }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const raw = (msg.args?.join(' ') ?? '').trim()
        const opts = parseArgs(raw)

        if (!opts.query) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const defaults = getStickerDefaults()
        const packName = opts.packName || opts.query
        const authorName = opts.authorName || defaults.author || msg.senderName || 'Pinterest'

        const allPins = await kumpulkanPin(opts.query, opts.total)
        if (!allPins.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${opts.query}"`)
        }

        const picks = shuffle(allPins).slice(0, opts.total)
        await msg.reply(helper.proses[0].replace('<query>', opts.query).replace('<jumlah>', String(picks.length)))

        const { sources, failed } = await buatStiker(picks, { packName, authorName, cropDim: opts.cropDim })
        if (!sources.length) throw new Error('semua gambar gagal diunduh')

        if (typeof msg.client.sendStickerPack !== 'function') {
            throw new Error('sendStickerPack tidak tersedia')
        }
        await msg.client.sendStickerPack(msg.from, sources, msg.key, {
            name: packName,
            publisher: authorName,
            description: `Pinterest: ${opts.query}`
        })

        await msg.reply(helper.selesai[0].replace('<jumlah>', String(sources.length)) + (failed ? `, ${failed} Gagal` : ''))
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('pinpack', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'pinpack', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['pinpack'],
        Alias: ['pinp'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕡𝕚𝕟𝕡𝕒𝕔𝕜', '', '❓ Mengubah Gambar Pinterest Menjadi Paket Stiker.', '❓ Format: Query|Total|Crop|Author|Packname'],
        kosong: ['⚠️ Tidak Ada Hasil Pinterest Untuk'],
        proses: ['⏳ Sedang Memproses "<query>" Sebanyak <jumlah> Gambar, Mohon Tunggu Sebentar...'],
        selesai: ['✅ <jumlah> Stiker Terkirim'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}