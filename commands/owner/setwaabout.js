import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { setStatusText } from '../../lib/handler/waweb.js'

const MAKS = 139

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const input = String(msg.text ?? '').trim()
        if (!input) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(
                `💬 *About WA bot*\n\n` +
                `\`${msg.prefix}setwaabout <teks>\` — ganti "Pesan saya"\n` +
                `\`${msg.prefix}setwaabout clear\` — kosongin\n\n` +
                `_Maks ${MAKS} karakter._`
            )
        }
        const teks = ['clear', 'hapus', 'kosong', 'reset'].includes(input.toLowerCase()) ? '' : input.slice(0, MAKS)
        await setStatusText(msg.client, teks)
        await msg.react('✅').catch(() => {})
        return msg.reply(
            teks ? `✅ *About WA diganti* → "${teks}"` : '✅ *About WA dikosongin.*'
        )
    } catch (err) {
        if (debugAktif()) logError('setwaabout', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setwaabout', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['setwaabout'],
        Alias: ['waabout', 'setabout', 'setstatuswa'],
        Category: ['owner'],
        Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setwaabout',
            '',
            '❓ Mengatur About WhatsApp',
            '📌 Contoh: <prefix>setwaabout <teks>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
