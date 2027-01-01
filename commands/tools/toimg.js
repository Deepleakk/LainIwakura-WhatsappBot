import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    ambilMedia,
    deteksiBuffer,
    kirimFoto,
    konversi,
    unduhMedia
} from '../../lib/function/convert-media.js'

async function run(msg, helper) {
    const media = ambilMedia(msg)
    const bisa = media && ['sticker', 'image', 'video', 'gif', 'ptv'].includes(media.jenis)
    if (!bisa) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const buffer = await unduhMedia(msg, media.sumber)
        const isi = deteksiBuffer(buffer)
        if (!isi.gambar) {
            throw new Error(`isinya bukan gambar/video, terdeteksi: ${isi.wadah}`)
        }

        const hasil = await konversi('convert.toimage', { buffer })
        const caption = (msg.args?.join(' ') ?? '').trim()

        await kirimFoto(msg, hasil.buffer, {
            mimetype: 'image/png',
            lebar: hasil.lebar,
            tinggi: hasil.tinggi,
            caption: caption || `🖼️ ${hasil.lebar}×${hasil.tinggi} · ${(hasil.buffer.length / 1024).toFixed(0)} KB`
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('toimg', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'toimg', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['toimg'],
        Alias: ['toimage', 'tofoto'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕥𝕠𝕚𝕞𝕘', '', '❓ Mengubah Stiker, Video, Atau GIF Menjadi Foto.', '❓ Reply Media Lalu Kirim Command Ini.'],
        proses: ['⏳ Sedang Mengubah Media Menjadi Foto, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}