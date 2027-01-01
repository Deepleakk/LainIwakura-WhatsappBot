import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

const MAKS = 256

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const input = String(msg.text ?? '').trim()
        if (!input) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(
                `📍 *ALAMAT PROFIL WA*\n\n` +
                `\`${msg.prefix}setwaaddress <alamat>\` — ganti alamat\n` +
                `\`${msg.prefix}setwaaddress clear\` — kosongin\n\n` +
                `_Maks ${MAKS} karakter. Paling rapi kalau akunnya WhatsApp Business._`
            )
        }
        if (!msg.client?.business?.editBusinessProfile) {
            throw new Error('zapo versi ini ga punya business.editBusinessProfile')
        }
        const alamat = ['clear', 'hapus', 'kosong', 'reset'].includes(input.toLowerCase())
            ? ''
            : input.slice(0, MAKS)
        await msg.client.business.editBusinessProfile({ address: alamat })
        await msg.react('✅').catch(() => {})
        return msg.reply(alamat ? `✅ *Alamat WA diganti* → ${alamat}` : '✅ *Alamat WA dikosongin.*')
    } catch (err) {
        if (debugAktif()) logError('setwaaddress', err)
        await msg.react('❌').catch(() => {})
        return msg.reply(balasError(msg, 'setwaaddress', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 2,
        Name: ['setwaaddress'],
        Alias: ['waaddress', 'setalamat', 'setwaalamat'],
        Category: ['owner'],
        Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setwaaddress',
            '',
            '❓ Mengatur Alamat WhatsApp',
            '📌 Contoh: <prefix>setwaaddress <teks>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
