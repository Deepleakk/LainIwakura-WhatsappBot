import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getConfig } from '../../lib/handler/session-config.js'
import { ambilMedia, unduhMedia } from '../../lib/function/convert-media.js'
import {
    DAFTAR_ASET, labelAset,
    tulisAset, daftarStatusAset
} from '../../lib/function/asset.js'

/**
 * replaceassets — ganti file aset bot (audio / video / foto / stiker / shuffle)
 * lewat media yang di-REPLY user.
 *
 * Dua jalur (permintaan owner 2026-12-31):
 *   1. `.replaceassets` (reply media) → bot kirim BUTTON pilih mau ganti yang
 *      mana. PILIH MANUAL, jangan auto-detect: audio / video / foto / stiker /
 *      shuffle. "Foto" & "Shuffle" lanjut ke tombol kedua (landscape1-3 /
 *      shuffle1-5).
 *   2. Command langsung TANPA button: `.setaudioasset`, `.setvideoasset`,
 *      `.setlandscape1`, `.setlandscape2`, `.setlandscape3`, `.setstickerasset`
 *      — kecuali shuffle (shuffle cuma lewat `.replaceassets`).
 *
 * File yang ditulis = `config.json` → `path.<key>` (lihat lib/function/asset.js).
 * Media yang di-download ditahan sementara di memori (TTL 5 menit) karena
 * tombol dikirim DI PESAN TERPISAH, jadi pas tombolnya dipencet `msg.quoted`
 * udah bukan medianya lagi.
 */
const TTL_MS = 5 * 60 * 1000
const BATAS_BUFFER = 64 * 1024 * 1024
const pending = new Map()

/** key target per command langsung. */
const KEY_COMMAND = {
    setaudioasset: 'audio',
    setvideoasset: 'video',
    setlandscape1: 'landscape1',
    setlandscape2: 'landscape2',
    setlandscape3: 'landscape3',
    setstickerasset: 'sticker',
    setsuccessasset: 'success',
    setprocessasset: 'process'
}

/** jenis media yang diterima sebuah key aset. */
function jenisButuh(key) {
    if (key === 'audio') return 'audio'
    if (key === 'video' || key === 'success' || key === 'process') return 'video'
    return 'gambar' // landscape1-3, sticker, shuffle1-5
}

function jenisMedia(dari) {
    const j = String(dari?.jenis ?? '')
    if (j === 'audio') return 'audio'
    if (j === 'video' || j === 'gif' || j === 'ptv') return 'video'
    if (j === 'image' || j === 'sticker') return 'gambar'
    return j || 'lain'
}

function kunciPending(msg) {
    return `${msg.from}|${msg.senderLid || msg.senderNumber || msg.sender || ''}`
}

function simpanPending(msg, isi) {
    const k = kunciPending(msg)
    for (const [kk, v] of pending) {
        if (kk !== k && Date.now() - v.ts > TTL_MS) pending.delete(kk)
    }
    pending.set(k, { ...isi, ts: Date.now() })
}

function ambilPending(msg) {
    const k = kunciPending(msg)
    const v = pending.get(k)
    if (!v) return null
    if (Date.now() - v.ts > TTL_MS) { pending.delete(k); return null }
    return v
}

/** Unduh media yang di-reply (atau pesan itu sendiri) → {buffer, jenis}. */
async function ambilMediaReply(msg) {
    const media = ambilMedia(msg)
    if (!media) return null
    const buffer = await unduhMedia(msg, media.sumber)
    return { buffer, jenis: jenisMedia(media), mime: media.mime, nama: media.nama }
}

/** Nulis buffer ke key aset + cek jenisnya cocok. */
function tulisKe(msg, key, isi) {
    if (!DAFTAR_ASET.includes(key)) {
        return { ok: false, alasan: `aset *${key}* nggak dikenal.\nDaftar: ${DAFTAR_ASET.join(', ')}` }
    }
    if (jenisButuh(key) !== isi.jenis) {
        return {
            ok: false,
            alasan: `❌ *${labelAset(key)}* butuh media *${jenisButuh(key)}*, tapi yang di-reply *${isi.jenis}*.`
        }
    }
    try {
        const path = tulisAset(key, isi.buffer)
        return { ok: true, path }
    } catch (err) {
        return { ok: false, alasan: `❌ Gagal nulis aset: ${err.message}` }
    }
}

/** Kirim tombol pilih (native flow quick_reply) — id-nya command + prefix. */
async function kirimTombol(msg, teks, daftar) {
    let botName = 'Bot'
    try { botName = getConfig()?.ConfigBot?.Bot?.Name || 'Bot' } catch { /* fallback */ }
    await msg.client.message.send(msg.from, {
        interactiveMessage: {
            body: { text: teks },
            footer: { text: botName },
            nativeFlowMessage: {
                messageVersion: 1,
                buttons: daftar.map((b) => ({
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: b.label,
                        id: `${msg.prefix}replaceassets ${b.id}`
                    })
                }))
            }
        }
    }, msg.opsiReply())
}

const TOMBOL_UTAMA = [
    { label: '🎵 Audio', id: '-pilih audio' },
    { label: '🎬 Video', id: '-pilih video' },
    { label: '🖼️ Foto', id: '-pilih foto' },
    { label: '🏷️ Stiker', id: '-pilih sticker' },
    { label: '🎲 Shuffle', id: '-pilih shuffle' }
]

const TOMBOL_FOTO = [
    { label: 'Landscape 1', id: '-tulis landscape1' },
    { label: 'Landscape 2', id: '-tulis landscape2' },
    { label: 'Landscape 3', id: '-tulis landscape3' }
]

const TOMBOL_SHUFFLE = [1, 2, 3, 4, 5].map((n) => ({
    label: `Shuffle ${n}`, id: `-tulis shuffle${n}`
}))

function daftarStatus() {
    return daftarStatusAset()
        .map((a) => `${a.ada ? '✅' : '❌'} *${a.label}* — \`${a.path || '-'}\``)
        .join('\n')
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const cmd = String(msg.command ?? '').toLowerCase()
        const args = (msg.args ?? []).map((a) => String(a ?? '').trim()).filter(Boolean)
        const sub = (args[0] ?? '').toLowerCase()
        const nilai = (args[1] ?? '').toLowerCase()

        // ── 1. Command LANGSUNG (tanpa button): .setaudioasset dst ──────────
        if (KEY_COMMAND[cmd]) {
            const key = KEY_COMMAND[cmd]
            const isi = await ambilMediaReply(msg)
            if (!isi) {
                await msg.react('❓').catch(() => {})
                return msg.reply(
                    `❓ Reply *${jenisButuh(key)}* dulu, lalu kirim \`${msg.prefix}${cmd}\`\n` +
                    `Contoh: reply gambar → \`${msg.prefix}${cmd}\``
                )
            }
            const hasil = tulisKe(msg, key, isi)
            if (!hasil.ok) {
                await msg.react('❌').catch(() => {})
                return msg.reply(hasil.alasan)
            }
            await msg.react('✅').catch(() => {})
            return msg.reply(`✅ Aset *${labelAset(key)}* diganti → \`${hasil.path}\``)
        }

        // ── 2. Sub command: -pilih / -tulis / list ─────────────────────────
        if (sub === 'list' || sub === 'status') {
            await msg.react('✅').catch(() => {})
            return msg.reply(`📦 *DAFTAR ASET* (config.json → path)\n\n${daftarStatus()}`)
        }

        if (sub === '-pilih' || sub === 'pilih' || sub === '-tulis' || sub === 'tulis') {
            const adaPending = ambilPending(msg)

            if (sub === '-tulis' || sub === 'tulis') {
                if (!nilai) {
                    await msg.react('❓').catch(() => {})
                    return msg.reply(`❓ Mau nulis ke aset yang mana?\n${helper.help.join('\n')}`)
                }
                if (!adaPending) {
                    await msg.react('❓').catch(() => {})
                    return msg.reply(
                        '❓ Medianya udah kedaluwarsa (5 menit).\n' +
                        `Reply media dulu, lalu kirim \`${msg.prefix}replaceassets\` lagi.`
                    )
                }
                const hasil = tulisKe(msg, nilai, adaPending)
                if (!hasil.ok) {
                    await msg.react('❌').catch(() => {})
                    return msg.reply(hasil.alasan)
                }
                pending.delete(kunciPending(msg))
                await msg.react('✅').catch(() => {})
                return msg.reply(`✅ Aset *${labelAset(nilai)}* diganti → \`${hasil.path}\``)
            }

            // -pilih <jenis>
            if (!adaPending) {
                await msg.react('❓').catch(() => {})
                return msg.reply(
                    '❓ Belum ada media yang ditahan.\n' +
                    `Reply *${nilai || 'media'}* dulu, lalu kirim \`${msg.prefix}replaceassets\`.`
                )
            }
            if (nilai === 'foto') {
                await msg.react('🖼️').catch(() => {})
                return kirimTombol(
                    msg,
                    `🖼️ *Pilih foto yang mau diganti*\nMedia siap: *${adaPending.jenis}* · ${adaPending.nama}`,
                    TOMBOL_FOTO
                )
            }
            if (nilai === 'shuffle') {
                await msg.react('🎲').catch(() => {})
                return kirimTombol(
                    msg,
                    `🎲 *Pilih slot shuffle yang mau diganti*\nMedia siap: *${adaPending.jenis}* · ${adaPending.nama}`,
                    TOMBOL_SHUFFLE
                )
            }
            const key = { audio: 'audio', video: 'video', sticker: 'sticker' }[nilai]
            if (!key) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`❓ Pilihan *${nilai}* nggak dikenal.\n${helper.help.join('\n')}`)
            }
            const hasil = tulisKe(msg, key, adaPending)
            if (!hasil.ok) {
                await msg.react('❌').catch(() => {})
                return msg.reply(hasil.alasan)
            }
            pending.delete(kunciPending(msg))
            await msg.react('✅').catch(() => {})
            return msg.reply(`✅ Aset *${labelAset(key)}* diganti → \`${hasil.path}\``)
        }

        // ── 3. Mulai: butuh media yang di-reply ─────────────────────────────
        if (sub) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`❓ Sub command *${sub}* nggak dikenal.\n${helper.help.join('\n')}`)
        }

        const isi = await ambilMediaReply(msg)
        if (!isi) {
            await msg.react('❓').catch(() => {})
            return msg.reply(
                '❓ Reply *media* (gambar/video/audio/stiker) dulu, baru kirim command ini.\n\n' +
                `📦 Status aset sekarang:\n${daftarStatus()}`
            )
        }
        if (isi.buffer.length > BATAS_BUFFER) {
            await msg.react('❌').catch(() => {})
            return msg.reply('❌ Medianya kegedean (batas 64 MB) — pakai command langsung aja.')
        }

        simpanPending(msg, isi)
        await msg.react('🎯').catch(() => {})
        return kirimTombol(
            msg,
            `🎯 *Aset mau diganti yang mana?*\n` +
            `Media siap: *${isi.jenis}* · ${isi.nama}\n` +
            `Pilih manual salah satu tombol di bawah.`,
            TOMBOL_UTAMA
        )
    } catch (err) {
        if (debugAktif()) logError('replaceassets', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'replaceassets', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: [
            'replaceassets',
            'setaudioasset',
            'setvideoasset',
            'setlandscape1',
            'setlandscape2',
            'setlandscape3',
            'setstickerasset',
            'setsuccessasset',
            'setprocessasset'
        ],
        Alias: ['replaceasset', 'setaset', 'gantiaset'],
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
            '⌘ replaceassets',
            '',
            '❓ Ganti file aset bot (audio/video/foto/stiker/shuffle) lewat media yang di-reply.',
            '❓ Tombol dikirim biar kamu pilih manual — nggak ada auto-detect.',
            '❓ Command langsung tanpa button: setaudioasset · setvideoasset · setlandscape1 · setlandscape2 · setlandscape3 · setstickerasset · setsuccessasset · setprocessasset',
            '🎲 Shuffle cuma lewat tombol.',
            '📌 Contoh: <prefix>replaceassets (sambil reply gambar)',
            '📌 Contoh: <prefix>setlandscape1 (sambil reply gambar)',
            '📌 Contoh: <prefix>setsuccessasset (sambil reply video Success.mp4)',
            '📌 Contoh: <prefix>setprocessasset (sambil reply video Process.mp4)',
            '📌 Contoh: <prefix>replaceassets list'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
