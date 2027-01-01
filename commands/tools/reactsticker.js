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
                const payload = {
                    reactionMessage: {
                        key: {
                            remoteJid: targetKey.remoteJid || jid,
                            fromMe: !!targetKey.fromMe,
                            id: targetKey.id,
                            ...(targetKey.participant ? { participant: targetKey.participant } : {})
                        },
                        text: fallbackEmoji,
                        senderTimestampMs: Date.now(),
                        stickerMessage: {
                            url: up.url,
                            directPath: up.directPath,
                            mediaKey: up.mediaKey,
                            fileSha256: up.fileSha256,
                            fileEncSha256: up.fileEncSha256,
                            fileLength: webp.length,
                            mediaKeyTimestamp: up.mediaKeyTimestamp,
                            mimetype: 'image/webp',
                            width: 512,
                            height: 512,
                            isAnimated: false
                        }
                    }
                }
                return await client.message.send(jid, payload, {})
            }
        }
    } catch {}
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
        help: ['⌘ 𝕣𝕖𝕒𝕔𝕥𝕤𝕥𝕚𝕔𝕜𝕖𝕣', '', '❓ Mengirimkan Reaction Stiker Ke Pesan Target.'],
        proses: ['⏳ Sedang Memproses Reaction Stiker, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
