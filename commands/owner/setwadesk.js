import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { unescapeNewline } from '../../lib/function/sticker.js'

const MAKS = 512

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const input = String(msg.text ?? '').trim()
        if (!input) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(
                `📝 *DESKRIPSI PROFIL WA*\n\n` +
                `\`${msg.prefix}setwadesk <deskripsi>\` — ganti deskripsi\n` +
                `\`${msg.prefix}setwadesk baris1\\nbaris2\` — multi-baris\n` +
                `\`${msg.prefix}setwadesk clear\` — kosongin\n\n` +
                `_Maks ${MAKS} karakter. Paling rapi kalau akunnya WhatsApp Business._`
            )
        }
        if (!msg.client?.business?.editBusinessProfile) {
            throw new Error('zapo versi ini ga punya business.editBusinessProfile')
        }
        const desk = ['clear', 'hapus', 'kosong', 'reset'].includes(input.toLowerCase())
            ? ''
            : unescapeNewline(input).slice(0, MAKS)
        await msg.client.business.editBusinessProfile({ description: desk })
        await msg.react('✅').catch(() => {})
        return msg.reply(
            desk ? `✅ *Deskripsi WA diganti:*\n\n${desk}` : '✅ *Deskripsi WA dikosongin.*'
        )
    } catch (err) {
        if (debugAktif()) logError('setwadesk', err)
        await msg.react('❌').catch(() => {})
        return msg.reply(balasError(msg, 'setwadesk', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 2,
        Name: ['setwadesk'],
        Alias: ['wadesk', 'setwadeskripsi', 'setwadescription'],
        Category: ['owner'],
        Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setwadesk',
            '',
            '❓ Mengatur Deskripsi WhatsApp',
            '📌 Contoh: <prefix>setwadesk <teks>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
