import { readFileSync, existsSync } from 'node:fs'
import { Sticker, StickerTypes } from 'wa-sticker-formatter'
import { logError } from './log.js'
import { getConfig } from './session-config.js'
import { pathAset } from '../function/asset.js'

/**
 * React stiker — pesan STIKER yang di-link ke pesan target lewat
 * `messageContextInfo.messageAssociation` (`associationType: 11` =
 * STICKER_ANNOTATION, proto zapo-js). BUKAN reactionMessage (field-nya cuma
 * key/text/groupingKey/senderTimestampMs → sticker dibuang encode) dan BUKAN
 * quote. Fitur baru WA (Baileys PR #3468, merged 26 Des 2026).
 *
 * Dipakai di 2 tempat (Log 527):
 *  • command `.reactsticker` → `commands/tools/reactsticker.js`
 *  • `msg.react('✅')` di `lib/handler/message.js` → SEMUA react sukses command
 *    jadi stiker; gagal (❌) & status (⏳) tetap emoji biasa.
 *
 * Fallback selalu ada: kalau stiker gagal (aset hilang/upload error) → emoji
 * biasa (owner: "kalo gagal fallback ke react biasa ... 2-2nya gpp").
 */

async function buatStikerBuffer() {
    const img = pathAset('sticker')
    if (!existsSync(img)) return null
    // pack 'Reaction' tetap (owner: "packaname nya udh bener reaction"),
    // AUTHOR = NAMA BOT dari config (owner: "authon nya jgn bot, pake namabot")
    const namaBot = String(getConfig()?.ConfigBot?.Bot?.Name ?? '').trim() || 'Bot'
    const st = new Sticker(readFileSync(img), {
        pack: 'Reaction',
        author: namaBot,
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
            // zapo nge-merge `content.messageContextInfo` sendiri
            // (withMessageContextInfo di client/messaging/messages.js), jadi
            // tinggal nempel di content — upload stiker juga ditangani zapo.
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
    // fallback: emoji biasa
    return client.message.send(jid, { type: 'reaction', emoji: fallbackEmoji, target: targetKey }).catch(() => {})
}
