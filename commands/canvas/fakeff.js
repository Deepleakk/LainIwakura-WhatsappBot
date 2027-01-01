import { makeFakeFF } from '../../lib/handler/makerengines/fakeff.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = msg.args.join(' ').trim()
        const [username, lobbyStr] = text.split('|').map((v) => v?.trim())

        if (!username) return msg.reply(helper.help.join('\n'))

        const buffer = await makeFakeFF({ username, lobby: lobbyStr ? Number(lobbyStr) : undefined })
        const uploaded = await msg.client.message.upload(buffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png',
                caption: `— *FAKE LOBBY FREE FIRE* —\n\n✎ *Username:* ${username}`
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('fakeff', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'fakeff', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['fakeff'],
        Alias: [],
        Category: ['canvas'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕗𝕒𝕜𝕖𝕗𝕗', '', '❓ Membuat Kartu Palsu Lobby Free Fire.', '❓ Format: Username | Kode Lobby'],
        proses: ['⏳ Sedang Membuat Kartu, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}