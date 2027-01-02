import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    bacaAutorespond, tulisAutorespond, normalisasi
} from '../../lib/handler/autorespond.js'
import { ambilMedia, unduhMedia } from '../../lib/function/convert-media.js'

/**
 * autorespond — kelola balasan otomatis kata tertentu.
 *
 * Data: `database/autorespond.json` → `[{ "text": "...", "respond": "...", "media": {...}? }]`
 *
 *   .autorespond -text:hello -respond:haii          (teks doang)
 *   .autorespond -text:hello -respond:haii          (REPLY sticker/video/gambar/audio/gif)
 *   .autorespond -text:bot                           (REPLY sticker/media doang, tanpa teks)
 *     → kalau ada media yang di-reply, field `respond` diisi BUFFER media (base64),
 *       `media` cuma metadata kecil { jenis, mime }; tidak ada upload catbox,
 *       tidak ada file/folder tambahan. Teks `-respond:` (opsional) jadi caption.
 *   .autorespond list
 *   .autorespond del <text>
 *   .autorespond delall
 *
 * Deteksi & aturan tanda baca ada di lib/handler/autorespond.js.
 */

/** Ambil nilai flag `-nama:…` dari teks command (berhenti di flag berikutnya). */
function ambilFlag(teks, nama) {
    const t = String(teks ?? '')
    const m = new RegExp(`-${nama}:`, 'i').exec(t)
    if (!m) return ''
    const sisa = t.slice(m.index + m[0].length)
    const akhir = sisa.search(/\s-[a-z]+:/i)
    return (akhir >= 0 ? sisa.slice(0, akhir) : sisa).trim()
}

function jenisSimpan(dari) {
    const j = String(dari?.jenis ?? '')
    if (j === 'audio' || j === 'sticker' || j === 'image' || j === 'video' || j === 'gif') return j
    if (j === 'ptv') return 'video'
    return ''
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const sub = String(msg.args?.[0] ?? '').toLowerCase()

        // ── list ────────────────────────────────────────────────────────────
        if (sub === 'list' || sub === 'ls') {
            const daftar = bacaAutorespond()
            await msg.react(daftar.length ? '✅' : '🫥').catch(() => {})
            if (!daftar.length) return msg.reply('📭 Belum ada autorespond yang diset.')
            const baris = daftar.map((e, i) => {
                const media = e.media?.jenis ? ` · ${e.media.jenis}` : ''
                const teks = e.media ? (e.caption || (e.media.url ? e.respond : '(media)')) : e.respond
                return `${i + 1}. \`${e.text}\` → ${teks || '(media)'}${media}`
            })
            return msg.reply(`📋 *AUTORESPOND* (${daftar.length})\n\n${baris.join('\n')}`)
        }

        // ── del / delall ────────────────────────────────────────────────────
        if (sub === 'del' || sub === 'hapus' || sub === 'delete') {
            const target = (msg.args?.[1] ?? '').trim()
            if (!target) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`contoh: ${msg.prefix}autorespond del hello`)
            }
            const kunci = normalisasi(target)
            const lama = bacaAutorespond()
            const sisa = lama.filter((e) => normalisasi(e.text) !== kunci)
            if (sisa.length === lama.length) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`autorespond \`${target}\` nggak ketemu`)
            }
            tulisAutorespond(sisa)
            await msg.react('🗑️').catch(() => {})
            return msg.reply(`🗑️ autorespond \`${target}\` dihapus (${sisa.length} tersisa)`)
        }

        if (sub === 'delall' || sub === 'clear') {
            const lama = bacaAutorespond()
            tulisAutorespond([])
            await msg.react('🗑️').catch(() => {})
            return msg.reply(`🗑️ semua autorespond dihapus (${lama.length} entri)`)
        }

        // ── tambah / update ─────────────────────────────────────────────────
        const teks = ambilFlag(msg.text, 'text')
        const respon = ambilFlag(msg.text, 'respond')
        const sumber = ambilMedia(msg)
        const jenis = sumber ? jenisSimpan(sumber) : ''

        // Teks respond boleh kosong KALAU ada media yang di-reply (media-only).
        if (!teks || (!respon && !jenis)) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        // media (opsional): buffer-nya langsung jadi isi `respond` (base64).
        // Tidak upload catbox, tidak bikin file/folder tambahan.
        let media = null
        let isiRespond = respon
        let caption = ''
        if (sumber && jenis) {
            try {
                const buffer = await unduhMedia(msg, sumber.sumber)
                if (!buffer?.length) throw new Error('buffer media kosong')
                media = { jenis, mime: sumber.mime || '', size: buffer.length }
                isiRespond = buffer.toString('base64')
                caption = respon || ''
            } catch (err) {
                if (debugAktif()) logError('autorespond-media', err)
                await msg.react('⚠️').catch(() => {})
                return msg.reply(
                    `⚠️ Media gagal diunduh: ${err.message}\n` +
                    'Respon disimpan tanpa media — kirim ulang kalau mau medianya ikut.'
                )
            }
        }

        const kunci = normalisasi(teks)
        const daftar = bacaAutorespond()
        const idx = daftar.findIndex((e) => normalisasi(e.text) === kunci)
        const entri = {
            text: teks,
            respond: isiRespond || '',
            ...(media ? { media } : {}),
            ...(caption ? { caption } : {})
        }

        let hasil
        if (idx >= 0) {
            daftar[idx] = entri
            hasil = `🔄 autorespond \`${teks}\` diperbarui`
        } else {
            daftar.push(entri)
            hasil = `✅ autorespond ditambah: \`${teks}\` → ${media ? `(media ${jenis})` : respon}`
        }
        tulisAutorespond(daftar)

        await msg.react('✅').catch(() => {})
        return msg.reply(
            hasil +
            (media
                ? `\nmedia: ${media.jenis} (buffer base64 di \`respond\`, ${(media.size / 1024).toFixed(1)} KB)` +
                  (caption ? ` · caption: ${caption}` : '')
                : '\nmedia: tidak ada') +
            `\ndeteksi: kata *${teks}* (huruf bebas, tanda baca kecuali . , ! ? diabaikan)`
        )
    } catch (err) {
        if (debugAktif()) logError('autorespond', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'autorespond', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['autorespond'],
        Alias: ['autorespon', 'balasotomatis'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ autorespond',
            '',
            '❓ Balas otomatis kalau ada kata tertentu di pesan user.',
            '❓ Data disimpan di database/autorespond.json',
            '❓ Reply sticker/video/gambar/audio/gif biar medianya ikut — buffer media disimpan di field respond (tanpa catbox/file).',
            '❓ `-respond:` boleh dikosongkan kalau cuma mau balas media (sticker/gambar/video/audio).',
            '❓ Deteksi bebas huruf besar/kecil · tanda baca kecuali . , ! ? diabaikan',
            '📌 Contoh: <prefix>autorespond -text:hello -respond:haii',
            '📌 Contoh media: reply sticker lalu ketik <prefix>autorespond -text:bot',
            '📌 Contoh: <prefix>autorespond list',
            '📌 Contoh: <prefix>autorespond del hello'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
