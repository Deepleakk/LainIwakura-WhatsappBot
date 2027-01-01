import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const argUrl = (msg.args ?? []).find((a) => /^https?:\/\//i.test(String(a)))
        if (argUrl) {
            await msg.react('🔗').catch(() => {})
            return msg.reply(`🔗 ${argUrl}`)
        }

        if (!msg.quoted) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const buf = await msg.download?.()
        if (!buf?.length) throw new Error('media tidak bisa diunduh')

        const { catbox } = await import('@itsliaaa/starforge')
        const link = await catbox(Buffer.from(buf))
        if (!link) throw new Error('upload gagal, link kosong')

        await msg.react('✅').catch(() => {})
        return msg.reply(`${helper.selesai[0]} · ${(buf.length / 1024).toFixed(0)} KB\n${link}`)
    } catch (err) {
        if (debugAktif()) logError('tourl', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tourl', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['tourl'],
        Alias: ['upload'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕥𝕠𝕦𝕣𝕝', '', '❓ Mengubah Media Yang Di-Reply Menjadi Tautan.'],
        proses: ['⏳ Sedang Mengunggah Media, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Media Berhasil Diunggah'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}