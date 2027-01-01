import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { bacaAutorespond, tulisAutorespond, normalisasi } from '../../lib/handler/autorespond.js'
import { ambilMedia, unduhMedia } from '../../lib/function/convert-media.js'
import { uploadCatbox } from '../../lib/function/catbox.js'

/**
 * autorespond — kelola balasan otomatis kata tertentu.
 *
 * Data: `database/autorespond.json` → `[{ "text": "...", "respond": "...", "media": {...}? }]`
 *
 *   .autorespond -text:hello -respond:haii          (teks doang)
 *   .autorespond -text:hello -respond:haii          (REPLY sticker/video/gambar/audio/gif)
 *                                                 → medianya di-upload ke catbox dulu,
 *                                                   terus disimpan sebagai URL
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

        if (!teks || !respon) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        // media (opsional): di-upload ke CATBOX dulu, URL-nya yang disimpan
        let media = null
        const sumber = ambilMedia(msg)
        if (sumber) {
            try {
                const buffer = await unduhMedia(msg, sumber.sumber)
                const jenis = jenisSimpan(sumber)
                if (jenis) {
                    const url = await uploadCatbox(buffer, {
                        filename: sumber.nama || 'autorespond.bin',
                        mime: sumber.mime || 'application/octet-stream'
                    })
                    media = { jenis, url, mime: sumber.mime || '' }
                }
            } catch (err) {
                if (debugAktif()) logError('autorespond-media', err)
                await msg.react('⚠️').catch(() => {})
                return msg.reply(
                    `⚠️ Media gagal di-upload ke catbox: ${err.message}\n` +
                    'Respon disimpan tanpa media — kirim ulang kalau mau medianya ikut.'
                )
            }
        }

        const kunci = normalisasi(teks)
        const daftar = bacaAutorespond()
        const idx = daftar.findIndex((e) => normalisasi(e.text) === kunci)
        const entri = { text: teks, respond: respon, ...(media ? { media } : {}) }

        let hasil
        if (idx >= 0) {
            daftar[idx] = entri
            hasil = `🔄 autorespond \`${teks}\` diperbarui`
        } else {
            daftar.push(entri)
            hasil = `✅ autorespond ditambah: \`${teks}\` → ${respon}`
        }
        tulisAutorespond(daftar)

        await msg.react('✅').catch(() => {})
        return msg.reply(
            hasil +
            (media ? `\nmedia: ${media.jenis} (catbox)` : '\nmedia: tidak ada') +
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
            '❓ Reply sticker/video/gambar/audio/gif biar medianya ikut (di-upload ke catbox dulu).',
            '❓ Deteksi bebas huruf besar/kecil · tanda baca kecuali . , ! ? diabaikan',
            '📌 Contoh: <prefix>autorespond -text:hello -respond:haii',
            '📌 Contoh: <prefix>autorespond list',
            '📌 Contoh: <prefix>autorespond del hello'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
