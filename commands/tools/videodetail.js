import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { writeFile, unlink } from 'node:fs/promises'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { ffprobePath } from '../../lib/function/ffmpeg-setup.js'
import { RichForward } from '../../lib/function/richforward.js'

/**
 * videodetail — semua informasi ffprobe soal sebuah video, dikelompokin
 * per kategori (format · stream video · stream audio · stream lain ·
 * chapters · programs) dan dikirim sebagai kartu AIRich (richforward)
 * dengan tabel markdown di display_text (jalur yang dirender klien).
 *
 * Dipakai buat ngeliat detail mentah (codec, quality, color, fps, disposition,
 * tags, …) — misalnya buat ngatur normalizer `.swhd`.
 *
 *   reply video + .videodetail
 *   kirim video dengan caption .videodetail
 */

const execP = promisify(execFile)

/* ── deteksi media video (pola resolveTargetMedia dari swhd.js) ── */
function targetVideo(target) {
    if (!target) return null
    const m = target.message || {}
    const vid = m.videoMessage
    const doc = m.documentMessage || m.documentWithCaptionMessage?.message?.documentMessage
    const mime = String(vid?.mimetype || doc?.mimetype || '')
    const namaFile = String(doc?.fileName || '')

    if (vid) return { mime: mime || 'video/mp4', nama: namaFile || null }
    if (doc) {
        const ext = namaFile.split('.').pop()?.toLowerCase() || ''
        if (mime.startsWith('video/') || ['mp4', 'mkv', 'avi', 'mov', 'webm', 'flv', 'ts'].includes(ext)) {
            return { mime: mime || 'video/mp4', nama: namaFile || null }
        }
    }
    if (mime.startsWith('video/')) return { mime, nama: namaFile || null }
    return null
}

/* ── format nilai biar kebaca manusia ── */
function fmtNilai(kunci, v) {
    if (v == null) return '-'
    if (typeof v === 'object') {
        try { return JSON.stringify(v) } catch { return String(v) }
    }
    const s = String(v)
    if (/(^|_)(duration|time)$/.test(kunci) && /^\d+(\.\d+)?$/.test(s)) {
        const n = Number(s)
        return `${n.toFixed(3)} dtk`
    }
    if (kunci === 'size' && /^\d+$/.test(s)) {
        const n = Number(s)
        const satuan = ['B', 'KB', 'MB', 'GB']
        let i = 0, x = n
        while (x >= 1024 && i < satuan.length - 1) { x /= 1024; i++ }
        return `${x.toFixed(i ? 2 : 0)} ${satuan[i]} (${n.toLocaleString('id-ID')} B)`
    }
    if (kunci === 'bit_rate' && /^\d+$/.test(s)) {
        const n = Number(s)
        return n >= 1000000 ? `${(n / 1000000).toFixed(2)} Mbps (${n} bps)` : `${(n / 1000).toFixed(0)} kb/s (${n} bps)`
    }
    if (kunci === 'r_frame_rate' || kunci === 'avg_frame_rate') {
        const [a, b] = s.split('/').map(Number)
        if (b) return `${(a / b).toFixed(3)} fps (${s})`
        if (a) return `${a} fps (${s})`
    }
    if (kunci === 'sample_rate' && /^\d+$/.test(s)) return `${Number(s).toLocaleString('id-ID')} Hz`
    return s
}

/** Baris tabel dari satu objek ffprobe — SEMUA kunci ikut, prioritas duluan. */
function barisDari(obj, prioritas = [], lewati = []) {
    const rows = []
    const keys = Object.keys(obj || {})
    const urut = [
        ...prioritas.filter((k) => keys.includes(k)),
        ...keys.filter((k) => !prioritas.includes(k))
    ]
    for (const k of urut) {
        if (lewati.includes(k)) continue
        const v = obj[k]
        if (v == null || v === '') continue
        if (typeof v === 'object' && !Array.isArray(v)) {
            // disposition / tags → satu baris per isi (yang mati/skip)
            for (const [k2, v2] of Object.entries(v)) {
                if (v2 == null || v2 === '' || v2 === 0) continue
                rows.push([`${k}.${k2}`, fmtNilai(k2, v2)])
            }
        } else if (Array.isArray(v)) {
            if (v.length) {
                rows.push([k, v.map((x) => (x && typeof x === 'object') ? JSON.stringify(x) : String(x)).join(', ')])
            }
        } else {
            rows.push([k, fmtNilai(k, v)])
        }
    }
    return rows
}

/** Bersihin sel biar tabel markdown nggak patah. */
const bersih = (s) => String(s ?? '-').replace(/\s*\n\s*/g, ' ').trim() || '-'

const PRIORITAS_FORMAT = [
    'filename', 'format_name', 'format_long_name', 'nb_streams', 'nb_programs',
    'start_time', 'duration', 'size', 'bit_rate', 'probe_score'
]
const PRIORITAS_VIDEO = [
    'codec_name', 'codec_long_name', 'profile', 'level',
    'width', 'height', 'coded_width', 'coded_height',
    'pix_fmt', 'sample_aspect_ratio', 'display_aspect_ratio',
    'r_frame_rate', 'avg_frame_rate', 'time_base',
    'start_time', 'duration', 'nb_frames', 'bit_rate', 'bits_per_raw_sample',
    'color_range', 'color_space', 'color_transfer', 'color_primaries',
    'chroma_location', 'field_order', 'has_b_frames', 'is_avc', 'nal_length_size'
]
const PRIORITAS_AUDIO = [
    'codec_name', 'codec_long_name', 'profile',
    'sample_rate', 'channels', 'channel_layout', 'sample_fmt',
    'time_base', 'start_time', 'duration', 'nb_frames', 'bit_rate', 'bits_per_raw_sample'
]
const PRIORITAS_LAIN = [
    'codec_name', 'codec_long_name', 'codec_tag_string',
    'width', 'height', 'nb_frames', 'bit_rate', 'time_base', 'duration'
]

/** Tambah satu kategori (judul + tabel) ke kartu AIRich. */
function tambahKategori(rich, judul, rows, kepala = ['Kunci', 'Nilai']) {
    if (!rows?.length) return
    rich.addText(judul)
    rich.addTable([kepala, ...rows.map((r) => r.map(bersih))], { diTeks: true })
}

/* ── ffprobe penuh ── */
async function probeLengkap(path) {
    if (!ffprobePath) throw new Error('ffprobe tidak tersedia di server (jalankan ..restart / cek ffbin)')
    let stdout
    try {
        ({ stdout } = await execP(ffprobePath, [
            '-v', 'error',
            '-print_format', 'json',
            '-show_format',
            '-show_streams',
            '-show_chapters',
            '-show_programs',
            '-i', path
        ], { maxBuffer: 32 * 1024 * 1024 }))
    } catch (err) {
        throw new Error(`ffprobe gagal: ${String(err.stderr || err.message).slice(0, 200)}`)
    }
    try {
        return JSON.parse(stdout)
    } catch {
        throw new Error('ffprobe balikin JSON nggak valid')
    }
}

/* ── susun kartu ── */
async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    const tmp = []
    try {
        const target = msg.quoted || msg
        const info = targetVideo(target)
        if (!info) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const buffer = await withRetry(() => target.download(), {
            delayMs: 1500,
            label: 'videodetail download'
        })
        if (!buffer?.length || buffer.length < 16) {
            throw new Error('Buffer video kosong atau gagal di-download.')
        }

        const ext = /webm/.test(info.mime) ? '.webm' : /mkv/.test(info.mime) ? '.mkv' : '.mp4'
        const path = join(tmpdir(), `videodetail-${randomBytes(6).toString('hex')}${ext}`)
        tmp.push(path)
        await writeFile(path, buffer)

        const data = await probeLengkap(path)

        const namaFile = bersih(
            info.nama ||
            (data.format?.filename ? basename(String(data.format.filename)) : null) ||
            `video${ext}`
        ).replace(/[*_~`]/g, '')

        const rich = new RichForward(msg.client, { title: 'Video Detail' })
        rich.setCaption(`📁 *${namaFile}*`)

        // 1) FORMAT (container) — duration, size, bit_rate, tags, dst
        tambahKategori(rich, '📦 *FORMAT*', barisDari(data.format || {}, PRIORITAS_FORMAT))

        // 2) Tiap stream — kategorinya sendiri-sendiri (quality, codec, color, …)
        for (const [i, s] of (data.streams || []).entries()) {
            const tipe = String(s.codec_type || 'stream').toUpperCase()
            const ikon = tipe === 'VIDEO' ? '🎬' : tipe === 'AUDIO' ? '🔊' : '📝'
            const idx = s.index ?? i
            const judul = `${ikon} *${tipe} · STREAM #${idx}*${s.codec_name ? ` — \`${s.codec_name}\`` : ''}`

            let rows = []
            if (tipe === 'VIDEO' && s.width && s.height) {
                rows.push(['resolution', `${s.width}×${s.height}`])
            }
            const prioritas =
                tipe === 'VIDEO' ? PRIORITAS_VIDEO :
                tipe === 'AUDIO' ? PRIORITAS_AUDIO :
                PRIORITAS_LAIN
            // side_data_list dirender terpisah di bawah (tabel rapi, bukan JSON padat)
            rows = rows.concat(barisDari(s, prioritas, ['side_data_list']))
            tambahKategori(rich, judul, rows)

            // side data per stream — HDR / Dolby Vision / spherical / dst
            if (Array.isArray(s.side_data_list) && s.side_data_list.length) {
                const sd = []
                for (const [i2, sdItem] of s.side_data_list.entries()) {
                    for (const [k2, v2] of Object.entries(sdItem || {})) {
                        if (v2 == null || v2 === '') continue
                        sd.push([`${i2 + 1}. ${k2}`, fmtNilai(k2, v2)])
                    }
                }
                tambahKategori(rich, `📡 *SIDE DATA · STREAM #${idx}*`, sd,
                    ['Sisi data', 'Nilai'])
            }
        }

        // 3) CHAPTERS — kalau ada
        if (data.chapters?.length) {
            const rows = data.chapters.map((c, i) => {
                const [a, b] = String(c.time_base || '1/1').split('/').map(Number)
                const faktor = b ? a / b : 1
                const mulai = Number(c.start) * faktor
                const akhir = Number(c.end) * faktor
                return [
                    String(i + 1),
                    `${bersih(c.start)} (${mulai.toFixed(3)} dtk)`,
                    `${bersih(c.end)} (${akhir.toFixed(3)} dtk)`,
                    bersih(c.tags?.title || Object.values(c.tags || {})[0] || '-'),
                    bersih(c.time_base || '-')
                ]
            })
            tambahKategori(rich, `🎞️ *CHAPTERS (${data.chapters.length})*`, rows,
                ['#', 'start', 'end', 'judul', 'time_base'])
        }

        // 4) PROGRAMS — kalau ada
        for (const [i, pr] of (data.programs || []).entries()) {
            tambahKategori(rich, `📡 *PROGRAM #${pr.program_id ?? i}*`, barisDari(pr, ['program_id', 'program_num', 'nb_streams']))
        }

        await rich.send(msg.from, { quote: msg.key })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('videodetail', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'videodetail', err)).catch(() => {})
    } finally {
        for (const p of tmp) unlink(p).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['videodetail'],
        Alias: ['vdetail', 'videoinfo', 'ffprobe'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕧𝕚𝕕𝕖𝕠𝕕𝕖𝕥𝕒𝕚𝕝',
            '',
            '❓ Detail video lengkap lewat ffprobe: format, stream video/audio, chapters — semua informasi dikelompokin per kategori.',
            '📌 Contoh: <prefix>videodetail — reply video dulu',
            '📌 Contoh: <prefix>vdetail — kirim video dengan caption command itu'
        ],
        proses: ['⏳ Sedang Membaca Detail Video, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Gagal Membaca Detail Video!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
