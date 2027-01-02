/**
 * shortcut-msg.js — jembatan shortcut (reactcmd / stickercmd) ke command.
 *
 * Tujuan: menjalankan command lewat shortcut PERSIS seperti user mengetik
 * command itu sambil me-REPLY pesan target:
 *   - msg.isCmd/command/args/text/body diisi dari teks command
 *   - msg.quoted = pesan target (lengkap dengan rawMessage, type, text, download)
 *   - msg.reply / msg.opsiReply / msg.react / msg.key mengarah ke pesan TARGET
 *     (bukan ke stanza reaction/stiker pemicunya)
 *
 * Caranya: rakit event tiruan berisi teks command + contextInfo.quotedMessage
 * pesan target, lalu parsing lewat parseMessage(msg.client, event, { quoteKey }).
 */
import { proto } from 'zapo-js'
import { parseMessage } from './message.js'
import { getConfig } from './session-config.js'
import { cariPesanTersimpan } from './pesan-tersimpan.js'

function prefixUtama() {
    const raw = getConfig()?.ConfigBot?.Bot?.Prefix
    const list = Array.isArray(raw) ? raw : [raw]
    const p = list.map((x) => String(x ?? '').trim()).find(Boolean)
    return p || '.'
}

function teksCommand(cmdStr) {
    const teks = String(cmdStr ?? '').trim()
    if (!teks) return ''
    // buang prefix bawaan kalau user menyimpannya sekalian (mis. ";menu")
    return /^[.!/;#]/.test(teks) ? teks : `${prefixUtama()}${teks}`
}

function rakitPesanCommand(msg, cmdStr, { targetKey, isiTarget }) {
    const body = teksCommand(cmdStr)
    if (!body || !targetKey?.id) return null
    const from = msg.from
    const client = msg.client
    const asalKey = msg.key
    const creds = client?.auth?.credentials ?? {}
    const meJid = creds.meLid || creds.meJid || ''

    // participant pesan target: author sebenarnya (buat quote yang benar di grup/status)
    const remoteTarget = String(targetKey.remoteJid ?? '')
    let participantTarget = targetKey.participant || ''
    if (!participantTarget) {
        if (targetKey.fromMe) participantTarget = meJid
        else if (remoteTarget.endsWith('@s.whatsapp.net')) participantTarget = remoteTarget
        else if (remoteTarget.endsWith('@lid')) participantTarget = remoteTarget
        else if (msg.isGroup && asalKey?.participant) participantTarget = asalKey.participant
    }

    const contextInfo = {
        stanzaId: targetKey.id,
        participant: participantTarget || undefined,
        remoteJid: from
    }
    if (isiTarget) contextInfo.quotedMessage = isiTarget

    // Key buat quote/reaction balasan: pakai key target apa adanya; kalau
    // participant-nya kosong (mis. pesan bot sendiri), lengkapi dari hasil di atas.
    const quoteKey = targetKey.participant || !participantTarget
        ? targetKey
        : { ...targetKey, participant: participantTarget }

    const eventTiruan = {
        ...(msg.event ?? {}),
        key: asalKey,
        message: {
            extendedTextMessage: {
                text: body,
                contextInfo
            }
        },
        pushName: msg.pushName || msg.event?.pushName || '',
        messageTimestamp: msg.timestamp || msg.event?.messageTimestamp || Math.floor(Date.now() / 1000)
    }

    // quoteMessage = isi pesan TARGET (dipakai zapo sebagai contextInfo.quotedMessage)
    return parseMessage(eventTiruan, client, { quoteKey, quoteMessage: isiTarget })
}

/**
 * Shortcut dari reaction: emoji yg di-react → command, target = pesan yg diberi reaction.
 */
export async function pesanShortcutReact(msg, cmdStr) {
    const reactMsg = msg.message?.reactionMessage
    const targetKey = reactMsg?.key
    if (!targetKey?.id) return null
    let isiTarget = null
    try {
        const row = cariPesanTersimpan(targetKey.id, {
            thread: [targetKey.remoteJid, msg.from, 'status@broadcast'].filter(Boolean)
        })
        if (row?.message_bytes?.length) isiTarget = proto.Message.decode(row.message_bytes)
    } catch { /* target tidak ada di db → quoted kosong, tapi command tetap jalan */ }
    return rakitPesanCommand(msg, cmdStr, { targetKey, isiTarget })
}

/**
 * Shortcut dari stiker: stiker yg dikirim → command, target = stiker itu sendiri
 * (seolah user mengetik command sambil reply stiker).
 */
export function pesanShortcutSticker(msg, cmdStr) {
    const targetKey = msg.key
    const isiTarget = msg.message ?? msg.event?.message ?? null
    return rakitPesanCommand(msg, cmdStr, { targetKey, isiTarget })
}
