import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function hapusPesanCommand(msg) {
    try {
        if (!msg?.key?.id) return
        await msg.client.message.send(msg.from, { type: 'revoke', target: msg.key }, {})
    } catch {}
}

async function run(msg, helper) {
    const text = String((msg.args ?? []).join(' ')).trim()
    const target = String(msg.quoted?.id ?? msg.quoted?.key?.id ?? '').trim()

    if (!target || !text) {
        await msg.react('❌').catch(() => {})
        await msg.reply(
            `❓ *fmsg* — timpa isi pesan orang jadi teks kita\n\n` +
            `\`${msg.prefix}fmsg <teks>\` — reply pesan yang mau ditimpa\n\n` +
            `Contoh: \`${msg.prefix}fmsg halo semua\` (reply pesan target)\n` +
            `_Khusus admin grup & owner._`
        )
        await hapusPesanCommand(msg)
        return
    }

    await msg.react('⏳').catch(() => {})
    try {
        const res = await msg.client.fmsg(msg.from, { target, text })
        await msg.react('✅').catch(() => {})
        await hapusPesanCommand(msg)
        return res
    } catch (err) {
        if (debugAktif()) logError('fmsg', err)
        await msg.react('❌').catch(() => {})
        await hapusPesanCommand(msg)
        return
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['fmsg'],
        Alias: ['fakemsg', 'timpa'],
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
            '\u2318 fmsg',
            '',
            '❓ Meneruskan Pesan',
            '📌 Contoh: <prefix>fmsg'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
