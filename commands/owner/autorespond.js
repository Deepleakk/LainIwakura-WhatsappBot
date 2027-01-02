import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    bacaAutorespond, tulisAutorespond, normalisasi, simpanMediaAutorespond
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
 *                                                 → media disimpan LOKAL di
 *                                                   database/autorespond-media (tanpa catbox)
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
                const media = e.media?.url ? ` · ${e.media.jenis}` : ''
                return `${i + 1}. \`${e.text}\` → ${e.respond || '(media)'}${media}`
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

        // media (opsional): simpan LOKAL di database/autorespond-media (tanpa upload)
        let media = null
        if (sumber && jenis) {
            try {
                const buffer = await unduhMedia(msg, sumber.sumber)
                media = simpanMediaAutorespond(buffer, {
                    jenis,
                    mime: sumber.mime || '',
                    filename: sumber.nama || 'autorespond.bin'
                })
            } catch (err) {
                if (debugAktif()) logError('autorespond-media', err)
                await msg.react('⚠️').catch(() => {})
                return msg.reply(
                    `⚠️ Media gagal disimpan lokal: ${err.message}\n` +
                    'Respon disimpan tanpa media — kirim ulang kalau mau medianya ikut.'
                )
            }
        }

        const kunci = normalisasi(teks)
        const daftar = bacaAutorespond()
        const idx = daftar.findIndex((e) => normalisasi(e.text) === kunci)
        const entri = { text: teks, respond: respon || '', ...(media ? { media } : {}) }

        let hasil
        if (idx >= 0) {
            daftar[idx] = entri
            hasil = `🔄 autorespond \`${teks}\` diperbarui`
        } else {
            daftar.push(entri)
            hasil = `✅ autorespond ditambah: \`${teks}\` → ${respon || '(media)'}`
        }
        tulisAutorespond(daftar)

        await msg.react('✅').catch(() => {})
        return msg.reply(
            hasil +
            (media ? `\nmedia: ${media.jenis} (lokal ${(media.size / 1024).toFixed(1)} KB)` : '\nmedia: tidak ada') +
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
            '❓ Reply sticker/video/gambar/audio/gif biar medianya ikut (disimpan lokal, tanpa catbox).',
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
