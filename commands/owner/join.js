import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const raw = (msg.args ?? []).join(' ').trim()
    await msg.react('⏳').catch(() => {})
    try {
        if (!raw) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`pakai: \`${msg.prefix}join <link grup/saluran>\``)
        }

        const grup = /chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i.exec(raw)
        if (grup) {
            const code = grup[1]
            if (typeof msg.client.group?.joinGroupViaLink !== 'function') {
                await msg.react('❌').catch(() => {})
                return msg.reply('Client Ini Tidak Punya API Join Grup')
            }
            const hasil = await msg.client.group.joinGroupViaLink(code)
            await msg.react(hasil?.status === 'pending' ? '⏳' : '✅').catch(() => {})
            return msg.reply(
                hasil?.status === 'pending'
                    ? `permintaan masuk grup dikirim · nunggu persetujuan admin`
                    : `✅ udah masuk grup ${hasil?.groupJid ?? ''}`.trim()
            )
        }

        const saluran = /whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i.exec(raw)
        if (saluran) {
            const code = saluran[1]
            if (typeof msg.client.newsletter?.fetchByInvite !== 'function') {
                await msg.react('❌').catch(() => {})
                return msg.reply('Client Ini Tidak Punya API Saluran')
            }
            const meta = await msg.client.newsletter.fetchByInvite(code)
            if (!meta?.jid) {
                await msg.react('❌').catch(() => {})
                return msg.reply('Salurannya Tidak Terbaca, Periksa Linknya')
            }
            await msg.client.newsletter.follow(meta.jid)
            await msg.react('✅').catch(() => {})
            return msg.reply(`✅ ikut saluran ${meta.name ?? meta.jid}`)
        }

        await msg.react('❌').catch(() => {})
        return msg.reply(`Link Tidak Dikenali, Contoh: \`${msg.prefix}join https://chat.whatsapp.com/XXXX\``)
    } catch (err) {
        if (debugAktif()) logError('join', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'join', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['join'],
        Alias: ['joingc', 'joinch'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 join',
            '',
            '❓ Mengajak Bot Masuk Grup',
            '📌 Contoh: <prefix>join <link>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
