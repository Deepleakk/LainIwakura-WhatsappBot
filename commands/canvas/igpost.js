import { getQuotedOrDirectImage } from '../../lib/handler/makerassets.js'
import { jalankanMedia } from '../../lib/function/media-worker-pool.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = msg.args.join(' ').trim()
        const [username, likeStr, commentStr, repostStr] = text.split('|').map((v) => v?.trim())

        if (!username) return msg.reply(helper.help.join('\n'))

        const photoBuffer = await getQuotedOrDirectImage(msg.client, msg.event)
        if (!photoBuffer) return msg.reply(helper.tanpaFoto.join('\n'))

        const imgBuffer = await jalankanMedia('maker.igpost', {
            profilePhotoBuffer: photoBuffer,
            mainPhotoBuffer: photoBuffer,
            username,
            like: likeStr ? Number(likeStr) : undefined,
            comment: commentStr ? Number(commentStr) : undefined,
            repost: repostStr ? Number(repostStr) : undefined
        }, { timeoutMs: 120_000 })
        const uploaded = await msg.client.message.upload(imgBuffer, { type: 'image', mimetype: 'image/png' })
        await msg.client.message.send(msg.from, {
            imageMessage: {
                ...uploaded,
                mimetype: 'image/png',
                caption: `— *IG STORY MOCKUP* —\n\n✎ *Username:* ${username}`
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('igpost', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'igpost', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['igstory'],
        Alias: ['igpost'],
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
            '⌘ 𝕚𝕘𝕤𝕥𝕠𝕣𝕪',
            '',
            '❓ Gunakan ;;igstory Username | Like | Comment | Repost Untuk Membuat Mockup Story Instagram',
            '🖼️ Reply Foto Utama Terlebih Dahulu'
        ],
        tanpaFoto: ['⚠️ Foto Tidak Ditemukan!', 'Reply Atau Kirim Foto Terlebih Dahulu.'],
        proses: ['⏳ Sedang Membuat Mockup Story, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}