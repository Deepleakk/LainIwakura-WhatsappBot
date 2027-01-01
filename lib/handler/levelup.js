/**
 * levelup.js — sistem EXP & level naik.
 *
 * Trigger:
 *   - chat biasa (non-command): +10 exp via triggerChatExp(msg)
 *   - minigame: nanti dipanggil manual via awardExp(key, amount)
 *
 * Formula naik level: threshold(L) = 500 + 200×L  (L0→1=500, L1→2=700, L2→3=900, ...)
 *   L0→L1 = 500, L1→L2 = 700, L2→L3 = 900, ...
 *
 * Notif level-up: orderMessage + foto Shuffle acak + quote reply ke orangnya.
 * Toggle: config.ConfigBot.Settings.levelupnotif (true/false, default true)
 */

import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addExp, expToNextLevel } from './lid-cache.js'
import { getConfig } from './session-config.js'
import { daftarShuffle, pathAset } from '../function/asset.js'
import { logError } from './log.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

// gambar shuffle diambil dari config.path (bukan hardcode nama file)
function randShuffle() {
    const list = daftarShuffle()
    return list[Math.floor(Math.random() * list.length)] || pathAset('shuffle1')
}

/** Load buffer Shuffle acak + resize jadi JPEG kecil buat thumbnail inline */
async function loadShuffleThumb() {
    try {
        const sharp = await (await import('../function/sharp-limit.js')).sharpTerbatas()
        const buf = readFileSync(randShuffle())
        // orderMessage thumbnail = JPEG inline buffer (bukan CDN URL)
        // resize 300x300 cover biar proporsional, quality 80
        return await sharp(buf).resize(300, 300, { fit: 'cover' }).jpeg({ quality: 80 }).toBuffer()
    } catch (err) {
        logError('levelup:thumb', err)
        return null
    }
}

/**
 * Kirim notif level-up pakai orderMessage + foto Shuffle + reply ke user.
 * @param {object} client - zapo client
 * @param {string} jid    - remoteJid chat
 * @param {object} msgKey - msg.key dari pesan user (buat quote/reply)
 * @param {number} newLevel
 * @param {number} remainExp
 * @param {string} key    - senderNumber/senderLid
 */
async function sendLevelUpNotif(client, jid, msgKey, newLevel, remainExp, key) {
    try {
        // cek toggle config — default ON kalo belum diset
        const cfg = getConfig()?.ConfigBot?.Settings ?? {}
        if (cfg.levelupnotif === false) return

        const thumb = await loadShuffleThumb()

        const nextExp = expToNextLevel(newLevel, remainExp)
        const text = `Congratulations You Are Now Level ${newLevel}\n${nextExp} More EXP to Go To Level ${newLevel + 1}`

        // quote ke pesan user biar dia di-reply langsung
        const quoteOpts = msgKey ? { quote: msgKey } : {}

        const orderPayload = {
            itemCount: newLevel,
            status: 1,
            surface: 1,
            message: text,
            orderTitle: 'Level Up!! 🎉',
            sellerJid: jid,
            token: key || '',
            totalAmount1000: 0,
            totalCurrencyCode: 'USD'
        }

        // thumbnail = Buffer JPEG inline (bukan CDN url/directPath)
        if (thumb) orderPayload.thumbnail = thumb

        await client.message.send(jid, {
            orderMessage: orderPayload
        }, quoteOpts)
    } catch (err) {
        logError('levelup:notif', err)
    }
}

/**
 * Trigger exp dari chat biasa (non-command). +10 exp per pesan.
 * Dipanggil di handler.js setelah logChat, sebelum dispatch.
 */
export async function triggerChatExp(msg) {
    try {
        const key = msg.senderNumber || msg.senderLid || msg.senderBare
        if (!key) return
        const result = addExp(key, 10)
        if (!result) return   // user belum ada di lid-cache, skip
        if (result.levelUp) {
            await sendLevelUpNotif(msg.client, msg.from, msg.key, result.newLevel, result.exp, key)
        }
    } catch (err) {
        logError('levelup:chatExp', err)
    }
}

/**
 * Award exp manual (buat minigame dll).
 * @param {object} client
 * @param {string} jid
 * @param {object|null} msgKey - msg.key buat reply, null kalo gak ada
 * @param {string} key - senderNumber atau senderLid
 * @param {number} amount
 */
export async function awardExp(client, jid, msgKey, key, amount = 10) {
    try {
        const result = addExp(key, amount)
        if (!result) return null
        if (result.levelUp) {
            await sendLevelUpNotif(client, jid, msgKey, result.newLevel, result.exp, key)
        }
        return result
    } catch (err) {
        logError('levelup:awardExp', err)
        return null
    }
}
