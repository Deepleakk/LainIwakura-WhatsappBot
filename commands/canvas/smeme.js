import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { buatMeme, buatMemeAnimasi, deteksiMediaGerak, mesinMeme } from '../../lib/function/meme.js'
import { getStickerDefaults, unescapeNewline } from '../../lib/function/sticker.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'

function pisahTeks(raw) {
    const idx = raw.indexOf('|')
    const topText = unescapeNewline((idx < 0 ? raw : raw.slice(0, idx)).trim())
    const bottomText = unescapeNewline(idx < 0 ? '' : raw.slice(idx + 1).trim())
    return { topText, bottomText }
}

function pilihTarget(msg) {
    const TARGET = /(image|sticker)/i
    if (msg.quoted && TARGET.test(msg.quoted.type ?? '')) return msg.quoted
    if (TARGET.test(msg.type ?? '')) return msg
    return null
}

async function renderStiker({ imageBuffer, topText, bottomText, asalSticker, defaults }) {
    const gerak = await deteksiMediaGerak(imageBuffer)

    if (gerak) {
        const { buffer: webpAnim, frame } = await buatMemeAnimasi({ imageBuffer, topText, bottomText })
        const { tulisWatermarkSticker } = await import('../../lib/function/sticker-exif.js')
        const stickerBuf = await tulisWatermarkSticker(webpAnim, {
            packname: defaults.packname,
            author: defaults.author
        })
        return { stickerBuf, gerak: true, infoRender: { animasi: true, frame, webpMentah: webpAnim.length } }
    }

    let bahan = imageBuffer
    if (asalSticker) bahan = await jalankanSharp('sharp.png', { buffer: imageBuffer })

    const memePng = await buatMeme({ imageBuffer: bahan, topText, bottomText })
    const { Sticker, StickerTypes } = await import('wa-sticker-formatter')
    const sticker = new Sticker(memePng, {
        pack: defaults.packname,
        author: defaults.author,
        type: StickerTypes.FULL,
        quality: 80
    })
    const stickerBuf = await sticker.toBuffer()
    return { stickerBuf, gerak: false, infoRender: { animasi: false, png: memePng.length } }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const raw = (msg.args?.join(' ') ?? '').trim()
        const { topText, bottomText } = pisahTeks(raw)
        const target = pilihTarget(msg)

        if (!target) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.tanpaMedia.join('\n'))
        }
        if (!topText && !bottomText) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const asalSticker = /sticker/i.test(target.type ?? '')
        const asalVideo = /video/i.test(target.type ?? '')
        const defaults = getStickerDefaults()

        let imageBuffer
        try {
            imageBuffer = await target.download()
            if (!imageBuffer?.length) throw new Error('media kosong')
        } catch {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.gagalUnduh.join('\n'))
        }

        const hasil = asalVideo
            ? await renderStiker({ imageBuffer, topText, bottomText, asalSticker, defaults })
            : await renderStiker({ imageBuffer, topText, bottomText, asalSticker, defaults })

        if (debugAktif()) {
            logError('[smeme]', JSON.stringify({
                jid: msg.from,
                dari: hasil.gerak ? (asalVideo ? 'video' : 'media-gerak') : (asalSticker ? 'sticker' : 'gambar'),
                atas: topText.length,
                bawah: bottomText.length,
                ...hasil.infoRender,
                webp: hasil.stickerBuf.length,
                mesin: mesinMeme(),
                pack: defaults.packname
            }))
        }

        await msg.client.message.send(msg.from, {
            type: 'sticker',
            media: hasil.stickerBuf
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('smeme', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'smeme', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['smeme'],
        Alias: ['memegen', 'memeimg'],
        Category: ['canvas'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕤𝕞𝕖𝕞𝕖',
            '',
            '❓ Gunakan ;;smeme Teks Atas|Teks Bawah Untuk Membuat Meme Dari Gambar Atau Stiker',
            '📝 Salah Satu Teks Boleh Kosong, Gunakan \\n Untuk Baris Baru',
            '🎬 Stiker Bergerak Dan Video Didukung, Hasilnya Stiker'
        ],
        tanpaMedia: ['⚠️ Media Tidak Ditemukan!', 'Kirim Atau Reply Gambar Dan Stiker Terlebih Dahulu.'],
        gagalUnduh: ['⚠️ Media Gagal Diunduh!', 'Silakan Coba Lagi.'],
        proses: ['⏳ Sedang Membuat Meme, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}