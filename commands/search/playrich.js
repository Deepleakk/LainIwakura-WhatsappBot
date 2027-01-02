import { readFile } from 'node:fs/promises'
import axios from 'axios'
import { cariLagu as cariLaguYt, cariVideo as cariVideoYt, unduhAudio, urlThumbnail } from '../../lib/function/ytsource.js'
import { httpsV4 } from '../../lib/function/net-v4.js'
import { pathAset } from '../../lib/function/asset.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

const UA_THUMB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36'

const fmtDur = (s) => {
    const n = Math.floor(Number(s) || 0)
    const m = Math.floor(n / 60)
    const detik = n % 60
    return `${m}:${String(detik).padStart(2, '0')}`
}

const fmtAngka = (n) => {
    try {
        return new Intl.NumberFormat('id-ID').format(Number(n) || 0)
    } catch {
        return String(Number(n) || 0)
    }
}

async function cariLagu(query) {
    const hasil = await cariLaguYt(query, { limit: 1 })
    const v = hasil[0]
    if (!v?.videoId) throw new Error(`tidak ada hasil buat "${query}"`)
    return {
        title: v.title || query,
        id: v.videoId,
        duration: v.seconds || 0,
        channel: v.author || '',
        thumbnail: v.thumbnail || urlThumbnail(v.videoId),
        description: v.description || '',
        viewCount: v.views || 0
    }
}

async function unduhLagu(id) {
    const hasil = await unduhAudio(id)
    if (!hasil?.buffer?.length) throw new Error('buffer audio kosong')
    return hasil
}

// Thumbnail YouTube asli (tanpa crop) — fallback berurutan dari kualitas tertinggi.
async function ambilThumb(id, thumbUrl) {
    const daftar = [
        id && `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
        thumbUrl,
        urlThumbnail(id)
    ].filter(Boolean)
    for (const url of daftar) {
        try {
            const r = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout: 15000,
                httpsAgent: httpsV4,
                headers: { 'User-Agent': UA_THUMB, Referer: 'https://www.youtube.com/' }
            })
            const buf = Buffer.from(r.data)
            if (buf?.length) return buf
        } catch {}
    }
    return null
}

// Jumlah like dari Return YouTube Dislike (soft-fail: null kalau gagal).
async function ambilLike(id) {
    try {
        const r = await axios.get('https://returnyoutubedislikeapi.com/votes', {
            params: { videoId: id },
            timeout: 8000,
            httpsAgent: httpsV4,
            validateStatus: () => true,
            headers: { 'User-Agent': UA_THUMB }
        })
        const n = Number(r?.data?.likes)
        return Number.isFinite(n) && r?.status === 200 ? n : null
    } catch {
        return null
    }
}

const rapikanDeskripsi = (teks) => String(teks ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220)

async function modeLagu(msg, arg, helper) {
    let pakaiFallback = false
    if (/(^|\s)(audio|fallback)(\s|$)/i.test(arg) && !arg.includes('|')) {
        pakaiFallback = true
        arg = arg.replace(/(^|\s)(audio|fallback)(\s|$)/gi, ' ').replace(/\s+/g, ' ').trim()
    }

    const [bagianKueri, ...sisa] = arg.split('|')
    const query = (bagianKueri ?? '').trim()
    const judulKartu = sisa.join('|').trim()
    if (!query) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.reply(helper.proses[0].replace('<query>', query))
    const lagu = await cariLagu(query)
    const [unduhan, likes] = await Promise.all([
        unduhLagu(lagu.id),
        ambilLike(lagu.id)
    ])
    const audio = unduhan.buffer
    const thumbUrl = unduhan.thumbnail || lagu.thumbnail
    const thumb = await ambilThumb(lagu.id, thumbUrl)

    const { RichForward } = await import('../../lib/function/richforward.js')

    const rich = new RichForward(msg.client, { title: 'Lain Iwakura' })
    // Thumbnail YouTube apa adanya (tanpa crop); kalau unduhan gagal, serahkan URL ke richforward.
    rich.addImage(thumb || thumbUrl, { alt: 'Thumbnail' })
    rich.addAudio(audio, { alt: lagu.title, gaya: 'v2', mimetype: 'audio/mpeg' })

    const deskripsi = rapikanDeskripsi(lagu.description)
    const baris = [
        `🎵 *${judulKartu || lagu.title}*`,
        lagu.channel ? `👤 ${lagu.channel}` : '',
        lagu.duration ? `⏱ ${fmtDur(lagu.duration)}` : '',
        deskripsi ? `📝 ${deskripsi}` : '',
        likes !== null ? `❤️ ${fmtAngka(likes)} like` : '',
        `🔗 https://youtu.be/${lagu.id}`
    ].filter(Boolean)
    rich.addText(baris.join('\n'))
    await rich.send(msg.from, msg.opsiReply())

    if (pakaiFallback) {
        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: audio,
            mimetype: 'audio/mpeg',
            seconds: Math.max(1, Math.floor(Number(lagu.duration) || 1)),
            ptt: false
        }, msg.opsiReply()).catch((err) => logError('playrich fallback audio', err))
    }

    await msg.react('✅').catch(() => {})
}

async function modeReplyAudio(msg, sumber, audioReply, arg, helper) {
    let buf
    try {
        buf = await sumber.download()
    } catch {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.gagalUnduh.join('\n'))
    }
    if (!buf?.length) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.audioKosong.join('\n'))
    }

    let argSisa = arg
    let pakaiFallback = false
    if (/(^|\s)(audio|fallback)(\s|$)/i.test(argSisa) && !argSisa.includes('|')) {
        pakaiFallback = true
        argSisa = argSisa.replace(/(^|\s)(audio|fallback)(\s|$)/gi, ' ').replace(/\s+/g, ' ').trim()
    }

    const [judulArg, ...sisa] = argSisa.split('|')
    const judul = (judulArg ?? '').trim() || 'Audio'
    const deskripsi = sisa.join('|').trim() || ''
    const modeDokumen = /(^|\s)(dokumen|document|doc)(\s|$)/i.test(argSisa) && !argSisa.includes('|')

    const { kirimMuse, kirimRichDokumen } = await import('../../lib/function/richforward.js')

    if (modeDokumen) {
        let cover = null
        try {
            const thumb = msg.quoted?.message?.documentMessage?.jpegThumbnail
            if (thumb?.length) cover = Buffer.from(thumb)
        } catch {}
        await kirimRichDokumen(msg.client, msg.from, {
            audio: buf,
            cover,
            mimetype: audioReply.mimetype || 'audio/ogg; codecs=opus',
            judul: judul === 'Audio' || /^(dokumen|document|doc)$/i.test(judul) ? 'Dokumen Audio' : judul,
            subjudul: deskripsi,
            quoted: msg.key
        })
        await msg.react('✅').catch(() => {})
        return
    }

    await kirimMuse(msg.client, msg.from, {
        audio: buf,
        mimetype: audioReply.mimetype || 'audio/mpeg',
        judul,
        deskripsi,
        quoted: msg.key
    })

    if (pakaiFallback) {
        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: buf,
            mimetype: audioReply.mimetype || 'audio/mpeg',
            ptt: audioReply.ptt === true,
            seconds: audioReply.seconds
        }, msg.opsiReply()).catch((err) => logError('playrich fallback audio', err))
    }

    await msg.react('✅').catch(() => {})
}

// Subcommand khusus reply audio: `dokumen` / `document` / `doc` (boleh plus audio/fallback).
const HANYA_DOKUMEN = /^(?:(?:audio|fallback)\s+)*(?:dokumen|document|doc)(?:\s+(?:audio|fallback))*$/i

// `;;playrich dokumen` TANPA reply audio = kirim rich document contoh (file HTML +
// halaman HTML inline), BUKAN cari/download lagu. Isinya dokumen beneran biar
// owner bisa lihat kartu dokumen + HTML inline-nya.
async function modeDokumenMandiri(msg) {
    const { kirimRichDokumen, buatHtmlDokumen, buatHtmlSheetDokumen } = await import('../../lib/function/richforward.js')
    let cover = null
    try {
        cover = await readFile(pathAset('landscape1'))
    } catch {}

    const judul = 'Dokumen Uji Rich'
    const subjudul = 'Contoh rich document dari YawaZenWA — satu bubble berisi kartu file, HTML inline, sumber, dan sheet 2 tab.'
    const ringkasan = '**Dokumen Uji Rich** siap dibuka.\n\n' +
        '- Kartu file HTML di atas — ketuk untuk membuka dokumen.\n' +
        '- Halaman HTML inline di bawahnya (cover, tabel, sumber).\n' +
        '- Ketuk **Lihat Detail** untuk sheet 2 tab: *Ringkasan* dan *Struktur*.\n' +
        '- Sumber dan pill saran ada di bagian bawah pesan.'
    const tabel = [
        ['Elemen', 'Primitive / Letak', 'Fungsi'],
        ['Progress', 'GenAIBotProgressStatusPrimitive', 'Tile sedang menyusun'],
        ['Ringkasan', 'GenAIMarkdownTextUXPrimitive', 'Teks markdown di atas kartu'],
        ['Kartu file', 'GenAIFilePrimitive', 'Buka dokumen HTML'],
        ['Pemisah', 'GenAIDividerPrimitive', 'Garis pemisah'],
        ['Sumber', 'GenAISearchResultPrimitive', '2 acuan + favicon'],
        ['Halaman', 'GenAIaeacdsnwHtmlPrimitive', 'HTML inline'],
        ['Sheet', 'embedded_screens', '2 tab interaktif'],
        ['Saran', 'GenAIFollowUpSuggestionPillPrimitive', 'Pill prompt']
    ]
    const sumber = [
        {
            title: 'LainIwakura-WhatsappBot',
            subtitle: 'Repositori bot WhatsApp ini',
            url: 'https://github.com/Deepleakk/LainIwakura-WhatsappBot',
            icon: cover
        },
        {
            title: 'Dokumen Uji Rich',
            subtitle: 'Contoh dokumen HTML dari YawaZenWA',
            url: 'https://lain-iwakura.dev/rich',
            icon: cover
        }
    ]
    const isiHtml = [
        '<h3>Tentang Rich Document</h3>',
        '<p>Pesan ini dikirim sebagai <b>rich document</b> kompleks dalam satu bubble: kartu file di atas, halaman HTML ini dirender langsung di chat, sumber, dan sheet interaktif 2 tab.</p>',
        '<ul>',
        '<li>Tile progress: <b>GenAIBotProgressStatusPrimitive</b> (primitive stable).</li>',
        '<li>Ringkasan: <b>GenAIMarkdownTextUXPrimitive</b> + submessage teks.</li>',
        '<li>Kartu file: <b>GenAIFilePrimitive</b> (dokumen HTML, bukan audio).</li>',
        '<li>Halaman: <b>GenAIaeacdsnwHtmlPrimitive</b> inline + tabel dan daftar sumber.</li>',
        '<li>Sheet: <b>FOAIDNixelButtonSheets</b> di <code>embedded_screens</code> dengan tab Ringkasan &amp; Struktur.</li>',
        '<li>Saran: <b>GenAIFollowUpSuggestionPillPrimitive</b>.</li>',
        '</ul>',
        '<p>Kalau semua bagian ini kelihatan di HP, berarti rich document versi kompleks sudah tampil dengan benar.</p>'
    ].join('')
    const isiStruktur = [
        '<h3>Urutan section di payload</h3>',
        '<ul>',
        '<li><code>GenAIBotProgressStatusPrimitive</code> — tile progress (stable)</li>',
        '<li><code>GenAIMarkdownTextUXPrimitive</code> — ringkasan</li>',
        '<li><code>GenAIFilePrimitive</code> — kartu file HTML + cover</li>',
        '<li><code>GenAIDividerPrimitive</code> — garis pemisah</li>',
        '<li><code>GenAISearchResultPrimitive</code> — sumber + favicon</li>',
        '<li><code>GenAIaeacdsnwHtmlPrimitive</code> — HTML inline</li>',
        '<li><code>GenAIFollowUpSuggestionPillPrimitive</code> — pill saran</li>',
        '<li><code>embedded_screens</code> — sheet 2 tab (tab Ringkasan &amp; Struktur)</li>',
        '</ul>',
        '<p>Semua elemen berada di <b>satu richResponseMessage</b> alias satu bubble, dengan <code>mediaDetailsMetadataList</code> yang mendaftar file, cover, dan favicon.</p>'
    ].join('')
    const dokumenHtml = '<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>' + judul +
        '</title></head><body><h1>' + judul + '</h1><p>' + subjudul + '</p>' + isiHtml + '</body></html>'
    const ukuran = Buffer.byteLength(dokumenHtml, 'utf8')

    const htmlInline = buatHtmlDokumen({
        judul, subjudul, cover, mimetype: 'text/html', size: ukuran,
        isi: isiHtml, tabel, sumber
    })
    const sheetRingkasan = buatHtmlSheetDokumen({
        judul, subjudul, cover, mimetype: 'text/html', size: ukuran,
        ringkasan, isi: isiHtml, tabel, sumber
    })
    const sheetStruktur = buatHtmlSheetDokumen({
        judul: judul + ' — Struktur',
        subjudul: 'Peta elemen di dalam satu bubble rich document',
        cover, mimetype: 'text/html', size: ukuran,
        ringkasan: 'Satu pesan rich berisi tile progress, ringkasan, kartu file, pemisah, kartu sumber, HTML inline, pill saran, dan sheet 2 tab.',
        isi: isiStruktur, tabel, sumber
    })

    await kirimRichDokumen(msg.client, msg.from, {
        dokumen: Buffer.from(dokumenHtml, 'utf8'),
        mimetype: 'text/html',
        fileName: 'dokumen-uji.html',
        judul,
        subjudul,
        cover,
        isiHtml,
        html: htmlInline,
        thinking: { title: 'Menyusun dokumen rich\u2026' },
        ringkasan,
        divider: true,
        sources: sumber,
        suggest: [';;playrich dokumen', '.menu'],
        sheet: {
            title: judul,
            tabs: [
                { header: 'Ringkasan', html: sheetRingkasan },
                { header: 'Struktur', html: sheetStruktur }
            ]
        },
        quoted: msg.key
    })
    await msg.react('✅').catch(() => {})
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const sumber = msg.quoted ?? msg
        const media = sumber?.message ?? sumber?.rawMessage ?? {}
        const audioReply = media.audioMessage
        const arg = (msg.args ?? []).join(' ').trim()

        if (!audioReply) {
            if (!arg) {
                await msg.react('❌').catch(() => {})
                return msg.reply(helper.help.join('\n'))
            }
            // `;;playrich dokumen` tanpa reply audio = kirim rich document contoh
            // (file HTML + HTML inline), JANGAN cari/download lagu.
            if (HANYA_DOKUMEN.test(arg)) {
                return await modeDokumenMandiri(msg)
            }
            return await modeLagu(msg, arg, helper)
        }

        return await modeReplyAudio(msg, sumber, audioReply, arg, helper)
    } catch (err) {
        if (debugAktif()) logError('playrich', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'playrich', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['playrich'],
        Alias: ['prich', 'musecard', 'richaudio'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕡𝕝𝕒𝕪𝕣𝕚𝕔𝕙',
            '',
            '❓ Mengubah Lagu Menjadi Kartu Dengan Foto Dan Pemutar.',
            '❓ Sub Command: Audio. Fallback. Dokumen',
            '❓ Format Judul Kartu: Query | Judul Kartu'
        ],
        gagalUnduh: ['⚠️ Audio Gagal Diunduh!', 'Silakan Coba Lagi.'],
        audioKosong: ['⚠️ Audio Kosong.'],
        proses: ['⏳ Sedang Mengunduh "<query>", Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
