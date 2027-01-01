import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { ambilHasil, cariSpotify, queryDariTeks, unduhSpotify } from '../../lib/function/spotify.js'

const angkaDari = (s) => {
    const m = /(?:^|\s)(\d{1,2})(?:\s|$)/.exec(String(s ?? '').trim())
    return m ? Number(m[1]) : 0
}

function dariSimpanan(msg, arg) {
    if (!msg.quoted) return null
    const idQuote = msg.quoted.id ?? msg.quoted.key?.id ?? ''
    const rec = idQuote ? ambilHasil(idQuote) : null
    if (!rec?.hasil?.length) return null
    const pilih = angkaDari(arg) || 1
    const pilihan = rec.hasil[Math.max(0, pilih - 1)] ?? rec.hasil[0]
    if (!pilihan) return null
    return { query: `${pilihan.title} ${pilihan.artist}`.trim(), pilih }
}

function dariTeksQuote(msg, arg) {
    if (!msg.quoted) return null
    const teksQuote = msg.quoted.text ?? msg.quoted.message?.conversation
        ?? msg.quoted.message?.extendedTextMessage?.text ?? ''
    const query = queryDariTeks(teksQuote)
    if (!query) return null
    return { query, pilih: angkaDari(arg) || angkaDari(teksQuote) || 1 }
}

function buatCaption(h) {
    return captionDownloader('Spotify', [
        ['Title', h.judul || '-'],
        ['Artist', h.artist || '-'],
        ['Album', h.album || '-'],
        ['Duration', h.durasi || '-'],
        ['Size', `${(h.audio.length / 1048576).toFixed(1)} MB`],
        ['Url', h.spotify || '']
    ])
}

async function run(msg, helper) {
    const arg = (msg.args ?? []).join(' ').trim()
    await msg.react('🎵').catch(() => {})
    try {
        let query = ''
        let pilih = 1

        const simpanan = dariSimpanan(msg, arg)
        if (simpanan) {
            query = simpanan.query
            pilih = simpanan.pilih
        }

        if (!query) {
            const teks = dariTeksQuote(msg, arg)
            if (teks) {
                query = teks.query
                pilih = teks.pilih
            }
        }

        if (!query) query = arg.replace(/^\d+\s*/, '').trim()
        if (!query) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        if (pilih > 1 || /^\d+$/.test(arg)) {
            const hasil = await cariSpotify(query, { limit: 10 })
            const pilihan = hasil[Math.max(0, pilih - 1)]
            if (pilihan) query = `${pilihan.title} ${pilihan.artist}`.trim()
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const h = await unduhSpotify(query)
        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: h.audio,
            mimetype: h.mimetype,
            ptt: false,
            fileName: `${h.judul}.mp3`
        }, msg.opsiReply ? msg.opsiReply() : {})

        await msg.reply(buatCaption(h)).catch(() => {})
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('spotifydl', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'spotifydl', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['spotifydl'],
        Alias: ['spotdl'],
        Category: ['downloader'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕤𝕡𝕠𝕥𝕚𝕗𝕪𝕕𝕝',
            '',
            '❓ Gunakan ;;spotifydl <judul> Untuk Mengunduh Lagu Spotify',
            '💬 Atau Reply Pesan Hasil ;;spotifysearch Dengan Angka, Contoh 3'
        ],
        proses: ['⏳ Sedang Mengunduh Lagu Spotify, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}