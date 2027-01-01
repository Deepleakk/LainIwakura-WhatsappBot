/** Target resolver promote/demote: reply pesan | tag (@) | nomor/lid. */
import { numberToLid } from './lid-cache.js'

export function normalizeNum(raw) {
    let d = String(raw ?? '').replace(/[^0-9]/g, '')
    if (d.startsWith('0')) d = '62' + d.slice(1)
    return d.length >= 8 ? d : ''
}

export async function resolveTargets(msg) {
    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid ?? []
    if (mentioned.length) return mentioned
    if (msg.quoted?.sender) return [msg.quoted.sender]
    const raw = String(msg.args?.[0] ?? '').trim()
    if (raw) {
        const digits = raw.replace(/[^0-9]/g, '')
        if (digits.length >= 14) return [digits + '@lid'] // lid mentah
        const n = normalizeNum(raw)
        if (n) return [numberToLid(n) || `${n}@s.whatsapp.net`]
    }
    return null
}
