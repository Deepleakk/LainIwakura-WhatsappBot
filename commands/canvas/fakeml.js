import { getQuotedOrDirectImage } from '../../lib/handler/makerassets.js'
import { jalankanMedia } from '../../lib/function/media-jalan.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const DEFAULT_AVATAR = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/Image/artworks-gWLRE6HyPH3DgVMG-ZFFxtg-t500x500.jpg'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = msg.args.join(' ').trim()
        const [username, rank, borderStr] = text.split('|').map((v) => v?.trim())

        if (!username) return msg.reply(helper.help.join('\n'))

        const ppBuffer = await getQuotedOrDirectImage(msg.client, msg.event)
        const avatar = ppBuffer ? `data:image/png;base64,${ppBuffer.toString('base64')}` : DEFAULT_AVATAR

        const buffer = await jalankanMedia('lib/handler/makerengines/fakeml.js', 'makeFakeML', [{
            avatar,
            username,
            rank: rank || 'imo',
            border: borderStr ? Number(borderStr) : undefined
        }])
        const uploaded = await msg.client.message.upload(buffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png',
                caption: `— *FAKE RANK CARD ML* —\n\n✎ *Username:* ${username}`
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('fakeml', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'fakeml', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['fakeml'],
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
        help: [
            '⌘ 𝕗𝕒𝕜𝕖𝕞𝕝',
            '',
            '❓ Gunakan ;;fakeml Username | Rank | Border Untuk Membuat Kartu Rank Palsu Mobile Legends',
            '🖼️ Reply Foto Sebagai Avatar, Opsional'
        ],
        proses: ['⏳ Sedang Membuat Kartu Rank, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}