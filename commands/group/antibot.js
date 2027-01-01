import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let g = getGroup(msg.from)
        if (!g) {
            try { await fetchGroupInfo(msg.client, msg.from) } catch {}
            g = getGroup(msg.from)
        }
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Grup belum terdata, coba lagi sebentar.')
        }

        const arg = String(msg.args?.[0] ?? '').toLowerCase()
        if (!arg) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(`🛡️ antibot: *${g.antibot ? 'ON' : 'OFF'}*\nPakai: \`${msg.prefix}antibot on\` / \`off\``)
        }

        const nyala = ['on', 'true', '1', 'aktif', 'enable'].includes(arg)
        const mati = ['off', 'false', '0', 'disable', 'nonaktif'].includes(arg)
        if (!nyala && !mati) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Gunakan \`on\` atau \`off\`.`)
        }

        updateGroup(msg.from, { antibot: nyala })
        await msg.react('✅').catch(() => {})
        return msg.reply(`🛡️ antibot: *${nyala ? 'ON' : 'OFF'}*`)
    } catch (err) {
        if (debugAktif()) logError('antibot', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'antibot', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['antibot'],
        Alias: ['botguard'],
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
        help: ['⌘ 𝕒𝕟𝕥𝕚𝕓𝕠𝕥', '', '❓ Mengaktifkan Proteksi Captcha Terhadap Akun Bot Asing Di Grup.'],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
