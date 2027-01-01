import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    ambilMedia,
    deteksiBuffer,
    kirimAudio,
    konversi,
    unduhMedia
} from '../../lib/function/convert-media.js'

async function run(msg, helper) {
    const media = ambilMedia(msg)
    const bisa = media && ['video', 'ptv', 'audio', 'gif'].includes(media.jenis)
    if (!bisa) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const buffer = await unduhMedia(msg, media.sumber)
        const isi = deteksiBuffer(buffer)
        if (!isi.gambar && !isi.audio) {
            throw new Error(`isinya bukan media audio/video, terdeteksi: ${isi.wadah}`)
        }

        const hasil = await konversi('convert.toaudio', { buffer })
        const detik = media.detikSumber || hasil.detik || 1

        await kirimAudio(msg, hasil.buffer, {
            mimetype: 'audio/mpeg',
            detik
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('toaud', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'toaud', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['toaud'],
        Alias: ['toaudio', 'tomp3'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕥𝕠𝕒𝕦𝕕', '', '❓ Mengubah Video Atau Voice Note Menjadi Audio MP3.', '❓ Reply Media Lalu Kirim Command Ini.'],
        proses: ['⏳ Sedang Mengubah Media Menjadi Audio, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}