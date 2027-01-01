import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    ambilMedia,
    BATAS,
    deteksiBuffer,
    kirimVideo,
    konversi,
    unduhMedia
} from '../../lib/function/convert-media.js'

function pesanTolak(media, helper, prefix) {
    const baris = media.jenis === 'audio' ? helper.tolakAudio[0] : helper.tolakDokumen[0]
    return [baris.replace('<prefix>', prefix), '', ...helper.help].join('\n')
}

async function run(msg, helper) {
    const media = ambilMedia(msg)
    if (!media) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    if (['audio', 'document'].includes(media.jenis)) {
        await msg.react('❌').catch(() => {})
        return msg.reply(pesanTolak(media, helper, msg.prefix))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const buffer = await unduhMedia(msg, media.sumber)
        const isi = deteksiBuffer(buffer)
        if (!isi.gambar) {
            throw new Error(`isinya bukan gambar/video, terdeteksi: ${isi.wadah}`)
        }

        if (!isi.animasi) {
            await msg.react('❌').catch(() => {})
            return msg.reply([helper.diam[0].replace('<prefix>', msg.prefix), '', ...helper.help].join('\n'))
        }

        const hasil = await konversi('convert.togif', { buffer })
        const caption = (msg.args?.join(' ') ?? '').trim()

        if (!hasil?.mp4?.length) throw new Error('konversi GIF gagal, mp4 kosong')
        if (hasil.mp4.length > BATAS.gif) {
            throw new Error(
                `hasil GIF ${(hasil.mp4.length / 1024 / 1024).toFixed(1)}MB, batas ${(BATAS.gif / 1024 / 1024).toFixed(0)}MB, coba video yang lebih pendek`
            )
        }

        await kirimVideo(msg, hasil.mp4, {
            mimetype: 'video/mp4',
            detik: hasil.detik,
            lebar: hasil.lebar,
            tinggi: hasil.tinggi,
            thumb: hasil.thumb,
            caption,
            gifPlayback: true,
            batas: BATAS.gif
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('togif', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'togif', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['togif'],
        Alias: ['togiphy', 'togifwa'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕥𝕠𝕘𝕚𝕗', '', '❓ Mengubah Video Atau Stiker Animasi Menjadi GIF Autoplay.', '❓ Reply Media Lalu Kirim Command Ini.'],
        tolakAudio: ['⚠️ Audio Tanpa Gambar Tidak Bisa Jadi GIF!'],
        tolakDokumen: ['⚠️ Dokumen Tanpa Gambar Tidak Bisa Jadi GIF!'],
        diam: ['⚠️ Gambar Diam Tidak Bisa Jadi GIF!', 'Gunakan <prefix>toimg Untuk Mengubahnya Menjadi Foto.'],
        proses: ['⏳ Sedang Mengubah Media Menjadi GIF, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}