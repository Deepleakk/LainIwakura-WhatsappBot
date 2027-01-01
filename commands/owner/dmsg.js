import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { cariStatusDariQuote } from '../../lib/handler/lastchat.js'

async function hapusPesanCommand(msg) {
    try {
        if (!msg?.key?.id) return
        await msg.client.message.send(msg.from, { type: 'revoke', target: msg.key }, {})
    } catch {}
}

async function run(msg, helper) {
    let target = String(msg.quoted?.id ?? msg.quoted?.key?.id ?? '').trim()
    if (!target) target = String(msg.args?.[0] ?? '').trim()
    if (!target) {
        await msg.react('❌').catch(() => {})
        await msg.reply(
            `❓ *dmsg* — hapus pesan diam-diam (tanpa notif "dihapus")\n\n` +
            `\`${msg.prefix}dmsg\` — reply pesan yang mau dihapus\n` +
            `\`${msg.prefix}dmsg <id pesan>\` — pakai id langsung\n\n` +
            `_Khusus admin grup & owner._`
        )
        await hapusPesanCommand(msg)
        return
    }

    await msg.react('⏳').catch(() => {})
    try {
        const ctx = msg.message?.extendedTextMessage?.contextInfo
            ?? msg.message?.imageMessage?.contextInfo
            ?? msg.message?.videoMessage?.contextInfo
            ?? {}
        const adalahStatus = /status@broadcast/i.test(String(msg.from ?? ''))
            || /status@broadcast/i.test(String(ctx.remoteJid ?? ''))
        let chatJid = msg.from
        let opsi = { target }
        if (adalahStatus) {
            chatJid = 'status@broadcast'
            const q = msg.quoted?.rawMessage ?? msg.quoted?.message
            const rec = q ? cariStatusDariQuote(q, {
                participant: ctx.participant ?? msg.quoted?.sender ?? '',
                waktu: Number(msg.timestamp) || Date.now(),
                maksUmurJam: 24 * 14
            }) : null
            opsi = {
                target: rec?.message_id ?? target,
                asJid: String(rec?.sender_jid ?? ctx.participant ?? '').trim() || undefined,
                fromMe: false
            }
        }
        const res = await msg.client.dmsg(chatJid, opsi)
        await msg.react('✅').catch(() => {})
        await hapusPesanCommand(msg)
        return res
    } catch (err) {
        if (debugAktif()) logError('dmsg', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'dmsg', err)).catch(() => {})
        await hapusPesanCommand(msg)
        return
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['dmsg'],
        Alias: ['delmsg', 'ghostdel'],
        Category: ['owner'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 dmsg',
            '',
            '❓ Mengirim Pesan Sekali Lihat',
            '📌 Contoh: <prefix>dmsg'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
