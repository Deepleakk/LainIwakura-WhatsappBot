import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { parseStickerArgs, unescapeNewline } from '../../lib/function/sticker.js'

function packDari(target) {
    const pesan = target?.message ?? target?.rawMessage ?? {}
    return pesan.stickerPackMessage ?? null
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const raw = (msg.args?.join(' ') ?? '').trim()
        const pack = packDari(msg.quoted)
        if (!pack) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.tanpaPack.join('\n'))
        }
        if (!raw) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const opts = parseStickerArgs(raw)
        if (opts.packname == null && !opts.packprem) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.formatSalah.join('\n'))
        }

        const name = unescapeNewline(opts.packname)
        const publisher = opts.author != null ? unescapeNewline(opts.author) : ''
        const { bersihkanPack, tandaiPremium } = await import('../../lib/function/sticker-pack.js')
        const dasar = bersihkanPack(pack) ?? pack
        const baru = { ...dasar, name, publisher }
        if (opts.packprem) Object.assign(baru, tandaiPremium(baru) ?? {})

        if (debugAktif()) {
            logError('[spackwm]', JSON.stringify({
                jid: msg.from,
                dari: pack.name ?? '',
                ke: name,
                author: publisher,
                stiker: Array.isArray(pack.stickers) ? pack.stickers.length : 0
            }))
        }

        await msg.client.message.send(msg.from, { stickerPackMessage: baru })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('spackwm', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'spackwm', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['spackwm'],
        Alias: ['setpackwm', 'packwm'],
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
            '⌘ 𝕤𝕡𝕒𝕔𝕜𝕨𝕞',
            '',
            '❓ Reply Sticker Pack Lalu Gunakan ;;spackwm Nama|Author Untuk Mengganti Nama Pack',
            '⭐ Tambahkan -packprem Untuk Sekaligus Menjadikan Pack Premium',
            'ℹ️ Hanya Pack Yang Di-Reply Yang Berubah, config.json Tidak Disentuh'
        ],
        tanpaPack: ['⚠️ Sticker Pack Tidak Ditemukan!', 'Reply Sticker Pack Terlebih Dahulu.'],
        formatSalah: ['⚠️ Format Salah!', 'Gunakan ;;spackwm Nama|Author Atau ;;spackwm -packprem:Nama|Author'],
        proses: ['⏳ Sedang Mengganti Nama Pack, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}