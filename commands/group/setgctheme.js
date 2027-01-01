import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import {
    ANIMASI_WALLPAPER,
    STOCK_PILIHAN,
    kirimChatTheme,
    uploadWallpaperCustom
} from '../../lib/function/chatz-theme.js'

const WARNA = {
    merah: 0xd32f2f, red: 0xd32f2f,
    biru: 0x1976d2, blue: 0x1976d2,
    hijau: 0x388e3c, green: 0x388e3c,
    kuning: 0xfbc02d, yellow: 0xfbc02d,
    ungu: 0x7b1fa2, purple: 0x7b1fa2,
    oranye: 0xf57c00, orange: 0xf57c00,
    pink: 0xd81b60,
    teal: 0x00796b,
    abu: 0x616161, grey: 0x616161, gray: 0x616161,
    hitam: 0x212121, black: 0x212121,
    putih: 0xfafafa, white: 0xfafafa,
    navy: 0x1a237e,
    coklat: 0x5d4037, brown: 0x5d4037
}

export function gelapkan(rgb) {
    const r = Math.round(((rgb >> 16) & 0xff) * 0.55)
    const g = Math.round(((rgb >> 8) & 0xff) * 0.55)
    const b = Math.round((rgb & 0xff) * 0.55)
    return ((r << 16) | (g << 8) | b) >>> 0
}

export function keArgb(rgb) {
    return ((0xff << 24) | (rgb & 0xffffff)) >>> 0
}

export function parseWarna(raw) {
    const s = String(raw ?? '').trim().toLowerCase()
    if (!s) return null
    if (WARNA[s] !== undefined) return WARNA[s]
    const hex = /^#?([0-9a-f]{6})$/.exec(s)
    if (hex) return parseInt(hex[1], 16)
    const pendek = /^#?([0-9a-f]{3})$/.exec(s)
    if (pendek) {
        const [r, g, b] = pendek[1].split('')
        return parseInt(r + r + g + g + b + b, 16)
    }
    return null
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const args = (msg.args ?? []).map(a => String(a).trim()).filter(Boolean)
        const sub = (args[0] ?? '').toLowerCase()

        if (sub === 'stock') {
            if (!args[1]) throw new Error(`butuh ID, contoh: ${msg.prefix}setgctheme stock wallpaper_sunset_001`)
            return await kirimTema(msg, { stockImageId: args[1] }, `stock ${args[1]}`)
        }

        if (sub === 'anim' || sub === 'animasi') {
            if (!ANIMASI_WALLPAPER.includes(args[1])) {
                throw new Error(`nama animasi harus salah satu: ${ANIMASI_WALLPAPER.join(', ')}`)
            }
            return await kirimTema(msg, { animatedId: args[1] }, `animasi ${args[1]}`)
        }

        if (!sub) {
            const gambar = msg.quoted?.message?.imageMessage || msg.message?.imageMessage
            if (gambar) return await pasangGambar(msg)
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        if (sub === 'custom') return await pasangGambar(msg)

        if (sub === 'reset' || sub === 'hapus' || sub === 'clear') {
            return await kirimTema(msg, { hapus: true }, 'tema dihapus (balik default)')
        }

        if (sub === 'bubble' || sub === 'warna') {
            const warnaRaw = args[1]
            if (!warnaRaw) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`pakai: ${msg.prefix}setgctheme bubble <warna|id> · masih eksperimental`)
            }
            const rgb = parseWarna(warnaRaw)
            const setting = { colorSchemeId: rgb !== null ? String(rgb) : String(warnaRaw) }
            if (rgb !== null) setting.solidColor = warnaRaw
            return await kirimTema(msg, setting, `bubble → ${warnaRaw} (eksperimental)`)
        }

        if (sub === 'status' || sub === 'info') {
            const g = msg.groupData ?? {}
            await msg.react('✅').catch(() => {})
            return msg.reply(
                `🎨 tema grup · ${g.theme ? JSON.stringify(g.theme) : 'belum ada catatan'}\n` +
                `catatan bot doang, bukan baca ulang dari server`
            )
        }

        const rgb = parseWarna(sub)
        if (rgb === null) {
            await msg.react('❌').catch(() => {})
            return msg.reply([`⚠️ Warna "${args[0]}" Tidak Dikenal.`, ...helper.help].join('\n'))
        }
        const warna = `#${rgb.toString(16).padStart(6, '0')}`
        return await kirimTema(msg, { solidColor: warna }, `warna ${args[0]}`)
    } catch (err) {
        if (debugAktif()) logError('setgctheme', err)
        await msg.react('❌').catch(() => {})
        const alasan = String(err?.message ?? err ?? '').split('\n')[0].slice(0, 160)
        await msg.reply(
            debugAktif()
                ? balasError(msg, 'setgctheme', err)
                : [helper.galat[0], alasan || helper.galat[1]].join('\n')
        ).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setgctheme'],
        Alias: ['gctheme', 'temagc'],
        Category: ['group'],
        Owner: false, Admin: true, Premium: false,
        Active: true, onlyGroup: true, onlyPrivate: false,
        BotAdmin: true,
    }

    const helper = {
        help: [
            '\u2318 setgctheme',
            '',
            '\u2753 Gunakan ;;setgctheme <warna> Untuk Mengatur Tema Chat Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
