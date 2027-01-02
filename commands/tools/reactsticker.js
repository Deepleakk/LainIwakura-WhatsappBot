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
        if (webp?.length) {
            // FIX (owner 2 Jan: "beneran bisa react pake sticker" — BENAR, saya
            // yang salah). Fitur react-stiker WA (baru; Baileys PR #3468): pesan
            // STIKER biasa yang di-link ke pesan target lewat
            // messageContextInfo.messageAssociation — BUKAN reactionMessage (itu
            // field-nya cuma key/text/groupingKey/senderTimestampMs, sticker
            // dibuang waktu encode → makanya dulu jatuh ke emoji) dan BUKAN quote.
            // associationType 11 = STICKER_ANNOTATION (proto zapo-js).
            // zapo nge-merge `content.messageContextInfo` sendiri (withMessageContextInfo),
            // jadi tinggal nempel di content — upload stiker juga ditangani zapo.
            const partisipan = targetKey.participant
                ? String(targetKey.participant).replace(/:\d+@/, '@')
                : undefined
            return await client.message.send(jid, {
                type: 'sticker',
                media: webp,
                messageContextInfo: {
                    messageAssociation: {
                        associationType: 11, // STICKER_ANNOTATION
                        parentMessageKey: {
                            remoteJid: targetKey.remoteJid || jid,
                            fromMe: !!targetKey.fromMe,
                            id: targetKey.id,
                            ...(partisipan ? { participant: partisipan } : {})
                        }
                    }
                }
            }, {})
        }
    } catch (err) {
        // log tanpa syarat debug — biar kegagalan kelihatan di panel
        logError('reactsticker kirim stiker', err)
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
            '❓ Mengirim Reaksi Stiker Ke Pesan Target (Fitur React Stiker WA).',
            '❓ Reply Pesan Yang Mau Dikasih Stiker Lalu Kirim Command Ini.',
            '📌 Contoh: <prefix>reactsticker'
        ],
        proses: ['⏳ Sedang Memproses Reaction Stiker, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
