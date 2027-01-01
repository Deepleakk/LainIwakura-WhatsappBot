
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = (msg.args ?? []).join(' ').trim()
        if (!text) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Pakai: ${msg.prefix}setgcname Nama Baru`)
        }
        await msg.client.group.setSubject(msg.from, text)
        await msg.reply(`✅ Nama grup → *${text}*`)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('setgcname', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setgcname', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setgcname'],
        Alias: [],
        Category: ['group'],
        Owner: false,
        Admin: true,
        BotAdmin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setgcname',
            '',
            '\u2753 Gunakan ;;setgcname <nama> Untuk Mengganti Nama Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
