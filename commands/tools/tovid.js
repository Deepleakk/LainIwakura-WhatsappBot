import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    ambilMedia,
    deteksiBuffer,
    kirimVideo,
    konversi,
    unduhMedia
} from '../../lib/function/convert-media.js'

function tolakKarenaJenis(media, helper, prefix) {
    const baris = media.jenis === 'audio' ? helper.tolakAudio : helper.tolakDokumen
    return baris.map((b) => b.replace('<prefix>', prefix)).join('\n')
}

async function run(msg, helper) {
    const media = ambilMedia(msg)
    if (!media) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    if (['audio', 'document'].includes(media.jenis)) {
        await msg.react('❌').catch(() => {})
        return msg.reply([tolakKarenaJenis(media, helper, msg.prefix), '', ...helper.help].join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const buffer = await unduhMedia(msg, media.sumber)
        const isi = deteksiBuffer(buffer)
        if (!isi.gambar) {
            throw new Error(`isinya bukan gambar/video, terdeteksi: ${isi.wadah}`)
        }

        const animasi = ['video', 'gif', 'ptv'].includes(media.jenis)
            ? true
            : (media.jenis === 'sticker' ? !!(isi.animasi || media.animasi) : false)
        const hasil = await konversi('convert.tovideo', { buffer, animasi })

        const caption = (msg.args?.join(' ') ?? '').trim() ||
            (animasi ? `🎬 ${hasil.detik}s · ${hasil.lebar}×${hasil.tinggi}` : '🎬 Foto Jadi Video 3 Detik')

        await kirimVideo(msg, hasil.buffer, {
            mimetype: 'video/mp4',
            detik: hasil.detik,
            lebar: hasil.lebar,
            tinggi: hasil.tinggi,
            thumb: hasil.thumb,
            caption
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('tovid', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tovid', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['tovid'],
        Alias: ['tovideo', 'tomp4'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕥𝕠𝕧𝕚𝕕', '', '❓ Mengubah Stiker, GIF, Atau Foto Menjadi Video MP4.', '❓ Reply Media Lalu Kirim Command Ini.'],
        tolakAudio: ['⚠️ Audio Tanpa Gambar Tidak Bisa Jadi Video!', 'Gunakan <prefix>toaud Untuk Mengubahnya Menjadi Audio.'],
        tolakDokumen: ['⚠️ Dokumen Tanpa Gambar Tidak Bisa Jadi Video!'],
        proses: ['⏳ Sedang Mengubah Media Menjadi Video, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}