import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { kirimReactSticker } from '../../lib/handler/react-sticker.js'

// Logika kirim stiker (associationType 11 STICKER_ANNOTATION + fallback emoji)
// pindah ke `lib/handler/react-sticker.js` (Log 527) — dipakai bareng sama
// `msg.react('✅')` di message.js biar semua react sukses command seragam.

async function run(msg, helper) {
    try {
        const target = msg.quoted?.key ?? msg.key
        await kirimReactSticker(msg.client, msg.from, target, '✅')
    } catch (err) {
        if (debugAktif()) logError('reactsticker', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'reactsticker', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['reactsticker'],
        Alias: ['stickerreact'],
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
            '⌘ 𝕣𝕖𝕒𝕔𝕥𝕤𝕥𝕚𝕔𝕜𝕖𝕣',
            '',
            '❓ Mengirim Reaksi Stiker Ke Pesan Target (Fitur React Stiker WA).',
            '❓ Reply Pesan Yang Mau Dikasih Stiker Lalu Kirim Command Ini.',
            '📌 Contoh: <prefix>reactsticker'
        ],
        proses: ['⏳ Sedang Memproses Reaction Stiker, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
