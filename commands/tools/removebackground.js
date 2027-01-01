import { removeBackground } from '../../lib/scraper/iloveimg-removebg.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

function resolveTargetImage(target) {
    if (!target) return { raw: {}, mime: '', isImage: false }
    const m = target.message || {}
    const doc = m.documentMessage || m.documentWithCaptionMessage?.message?.documentMessage
    const img = m.imageMessage

    const raw = img || doc || m[target.type] || {}
    let mime = raw.mimetype || raw.mimeType || ''

    let isImage = mime.startsWith('image/') && mime !== 'image/webp'
    if (!isImage && raw.fileName) {
        const ext = String(raw.fileName).split('.').pop()?.toLowerCase()
        if (['jpg', 'jpeg', 'png'].includes(ext)) {
            isImage = true
            if (!mime) mime = 'image/jpeg'
        }
    }
    return { raw, mime, isImage }
}

async function run(msg, helper) {
    const target = msg.quoted || msg
    const { isImage } = resolveTargetImage(target)

    if (!isImage) return msg.reply(helper.help.join('\n'))

    await msg.react('⏳').catch(() => {})
    try {
        const buffer = await withRetry(() => target.download(), {
            delayMs: 1500,
            label: 'removebg download media'
        })
        if (!buffer?.length || buffer.length < 100) throw new Error('buffer gambar kosong')

        await msg.reply(helper.proses.join('\n')).catch(() => {})

        const [res, payload] = await removeBackground(buffer)
        const out = payload?.data?.[0]
        if (res?.status !== 200 || !out?.image?.length) {
            throw new Error(`iLoveIMG: ${res?.response ?? 'gagal'} status ${res?.status ?? '?'}`)
        }

        const kb = (out.image.length / 1024).toFixed(1)
        const mime = out.mime?.startsWith('image/') ? out.mime : 'image/png'
        await withRetry(() => msg.client.message.send(msg.from, {
            type: 'image',
            media: out.image,
            mimetype: mime,
            caption: `${helper.selesai[0]}\n📦 Ukuran: *${kb} KB*`
        }, msg.opsiReply()), {
            delayMs: 1500,
            label: 'removebg send image'
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('removebackground', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'removebackground', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'removebackground run' })
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['removebackground'],
        Alias: ['removebg', 'rmbg', 'bgremove'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕣𝕖𝕞𝕠𝕧𝕖𝕓𝕒𝕔𝕜𝕘𝕣𝕠𝕦𝕟𝕕', '', '❓ Menghapus Latar Belakang Gambar Menjadi PNG Transparan.', '❓ Reply Gambar Lalu Kirim Command Ini.'],
        proses: ['⏳ Sedang Menghapus Latar Belakang, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Background Berhasil Dihapus'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}