import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { setPushName } from '../../lib/handler/waweb.js'

const MAKS = 25

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const client = msg.client
        const sekarang = client?.auth?.credentials?.me?.name || client?.auth?.credentials?.me?.pushName || '-'
        let nama = String(msg.text ?? '').trim()

        if (!nama) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(
                `📛 *Nama profil WA bot:* ${sekarang}\n\n` +
                `\`${msg.prefix}setwaname <nama>\` — ganti nama profil WhatsApp\n` +
                `_Nama di dalam bot (menu/caption) → \`${msg.prefix}setbotname\`_`
            )
        }
        if (nama.length > MAKS) nama = nama.slice(0, MAKS)

        await setPushName(client, nama)

        await msg.react('✅').catch(() => {})
        return msg.reply(
            `✅ *Nama profil WA diganti* → *${nama}*\n\n` +
            `_Muncul di profil WhatsApp (orang lain lihat). Kalau ga berubah di HP, ` +
            `tunggu sync beberapa detik._`
        )
    } catch (err) {
        if (debugAktif()) logError('setwaname', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setwaname', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['setwaname'],
        Alias: ['sewaname', 'waname'],
        Category: ['owner'],
        Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 sewaname',
            '',
            '❓ Menyewakan Nama Bot',
            '📌 Contoh: <prefix>sewaname <nama>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
