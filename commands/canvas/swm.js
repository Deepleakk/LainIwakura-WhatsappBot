import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { bacaWatermarkSticker, tulisWatermarkSticker } from '../../lib/function/sticker-exif.js'
import {
    cariStickerMessage,
    getStickerDefaults,
    kirimStickerSimpanAudio,
    parseStickerArgs,
    unescapeNewline
} from '../../lib/function/sticker.js'

const tampil = (s) => String(s ?? '').replace(/\n/g, '\\n') || '(Kosong)'

function pilihTarget(msg) {
    const target = msg.quoted?.['type'] ? msg.quoted : null
    if (!target) return { target: null }
    const jenis = String(target.type ?? '')
    const protoDari = cariStickerMessage(target.rawMessage)
        ?? cariStickerMessage(target.message)
        ?? null
    const isSticker = /sticker/i.test(jenis) || !!protoDari
    const isMedia = isSticker || /image|video/i.test(jenis)
    return { target, jenis, isSticker, isMedia }
}

function cariSumberStiker(msg) {
    return cariStickerMessage(msg.quoted?.rawMessage)
        ?? cariStickerMessage(msg.quoted?.message)
        ?? cariStickerMessage(msg.message?.extendedTextMessage?.contextInfo?.quotedMessage)
        ?? cariStickerMessage(msg.message?.imageMessage?.contextInfo?.quotedMessage)
        ?? null
}

async function buatStikerBaru(buffer, wmBaru) {
    const { Sticker, StickerTypes } = await import('wa-sticker-formatter')
    const sticker = new Sticker(buffer, {
        pack: wmBaru.packname,
        author: wmBaru.author,
        type: StickerTypes.FULL,
        quality: 80
    })
    return sticker.toBuffer()
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const defaults = getStickerDefaults()
        const raw = (msg.args?.join(' ') ?? '').trim()
        const { target, jenis, isSticker, isMedia } = pilihTarget(msg)

        if (!target) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.tanpaTarget.join('\n'))
        }
        if (!isMedia) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.bukanMedia.join('\n'))
        }

        let buffer
        try {
            buffer = await target.download()
        } catch {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.gagalUnduh.join('\n'))
        }
        if (!buffer?.length) throw new Error('media kosong')

        if (!raw) {
            if (!isSticker) {
                await msg.react('❌').catch(() => {})
                return msg.reply(helper.help.join('\n'))
            }
            const wm = await bacaWatermarkSticker(buffer)
            await msg.react('ℹ️').catch(() => {})
            return msg.reply([
                `${helper.lihat[0]}`,
                `Packname: ${tampil(wm.packname)}`,
                `Author: ${tampil(wm.author)}`,
                `Pack ID: ${wm.id || 'Kosong'}`,
                `EXIF: ${wm.adaExif ? 'Ada' : 'Tidak Ada'}`
            ].join('\n'))
        }

        const opts = parseStickerArgs(raw)
        if (opts.packname == null) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const wmBaru = {
            packname: unescapeNewline(opts.packname),
            author: opts.author != null ? unescapeNewline(opts.author) : ''
        }

        const hasil = isSticker
            ? await tulisWatermarkSticker(buffer, { packname: wmBaru.packname, author: wmBaru.author })
            : await buatStikerBaru(buffer, wmBaru)

        const stikerSumber = isSticker ? cariSumberStiker(msg) : null

        if (debugAktif()) {
            logError('[swm]', JSON.stringify({
                jid: msg.from,
                jenis,
                reencode: !isSticker,
                packname: wmBaru.packname,
                author: wmBaru.author,
                bytes: hasil.length,
                audioSumber: !!stikerSumber?.audioMessage
            }))
        }

        await kirimStickerSimpanAudio(msg.client, msg.from, hasil, stikerSumber, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('swm', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'swm', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['swm'],
        Alias: ['stickerwm', 'setwmsticker'],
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
            '⌘ 𝕤𝕨𝕞',
            '',
            '❓ Reply Stiker Lalu Gunakan ;;swm Packname|Author Untuk Mengganti Watermark',
            '📝 Isi [] Untuk Mengosongkan Watermark',
            '🎨 Gambar Atau Video Bisa Juga, Nanti Dibuatkan Stiker Baru'
        ],
        lihat: ['🏷️ Watermark Stiker Ini'],
        tanpaTarget: ['⚠️ Tidak Ada Stiker Yang Di-Reply!', 'Reply Stiker, Gambar, Atau Video Terlebih Dahulu.'],
        bukanMedia: ['⚠️ Yang Di-Reply Bukan Stiker, Gambar, Atau Video.'],
        gagalUnduh: ['⚠️ Media Gagal Diunduh!', 'Silakan Coba Lagi.'],
        proses: ['⏳ Sedang Mengganti Watermark, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}