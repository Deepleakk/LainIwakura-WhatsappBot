import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Sticker, StickerTypes } from 'wa-sticker-formatter'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { pathAset } from '../../lib/function/asset.js'

const IMG_PATH = () => pathAset('sticker')

async function buatStikerBuffer() {
    const img = IMG_PATH()
    if (!existsSync(img)) return null
    const st = new Sticker(readFileSync(img), {
        pack: 'Reaction',
        author: 'Bot',
        type: StickerTypes.FULL,
        quality: 75
    })
    return st.toBuffer()
}

export async function kirimReactSticker(client, jid, targetKey, fallbackEmoji = '✅') {
    if (!targetKey?.id) return null
    try {
        const webp = await buatStikerBuffer()
        if (webp?.length && client?.message?.upload) {
            const up = await client.message.upload(webp, { type: 'sticker', mimetype: 'image/webp' })
            if (up?.url) {
                // FIX (owner 2 Jan 2027: "masih react pake emoji"). Dulu kode ini
                // ngirim reactionMessage bawa field `stickerMessage` — TAPI spec
                // proto WA (zapo-js spec/proto) cuma punya field
                // key/text/groupingKey/senderTimestampMs → stickerMessage DIABAIKAN
                // encode-nya, reaksi gagal, dan jatuh ke fallback emoji.
                // WhatsApp memang NGGAK punya "sticker reaction" — jalur yang bener:
                // kirim stikernya sebagai BALASAN (quote) ke pesan target.
                return await client.message.send(
                    jid,
                    { type: 'sticker', media: webp },
                    { quote: targetKey }
                )
            }
        }
    } catch (err) {
        if (debugAktif()) logError('reactsticker kirim stiker', err)
    }
    return client.message.send(jid, { type: 'reaction', emoji: fallbackEmoji, target: targetKey }).catch(() => {})
}

async function run(msg, helper) {
    try {
        const target = msg.quoted?.key ?? msg.key
        await kirimReactSticker(msg.client, msg.from, target, '✅')
    } catch (err) {
        if (debugAktif()) logError('reactsticker', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'reactsticker', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['reactsticker'],
        Alias: ['stickerreact'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕣𝕖𝕒𝕔𝕥𝕤𝕥𝕚𝕔𝕜𝕖𝕣',
            '',
            '❓ Mengirim Stiker Sebagai Balasan (Reaction) Ke Pesan Target.',
            '❓ Reply Pesan Yang Mau Dikasih Stiker Lalu Kirim Command Ini.',
            '📌 Contoh: <prefix>reactsticker'
        ],
        proses: ['⏳ Sedang Memproses Reaction Stiker, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
