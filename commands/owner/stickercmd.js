import {
    kunciSticker, daftarStickerCmd, simpanStickerCmd, hapusStickerCmd
} from '../../lib/handler/cmd-shortcut.js'
import { cariStickerMessage } from '../../lib/function/sticker.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const cmd = String(msg.command ?? '').toLowerCase()
    await msg.react('⏳').catch(() => {})
    try {
        if (cmd === 'liststickercmd' || cmd === 'listcmdsticker') {
            const map = daftarStickerCmd()
            const entri = Object.entries(map)
            if (!entri.length) {
                await msg.react('ℹ️').catch(() => {})
                return msg.reply('📭 Daftar sticker command masih kosong.')
            }
            const baris = entri.map(([sha, c], i) => `${i + 1}. \`${sha.slice(0, 12)}…\` → \`${c}\``)
            await msg.react('📋').catch(() => {})
            return msg.reply(`📋 *Daftar Sticker Command (${entri.length})*\n\n${baris.join('\n')}`)
        }

        const st = cariStickerMessage(msg.quoted?.rawMessage ?? msg.quoted?.message ?? msg.message)
        const sha = kunciSticker(st)
        if (!sha) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`Reply stiker target lalu ketik \`${msg.prefix}${cmd}\``)
        }

        if (cmd === 'delstickercmd' || cmd === 'delcmdsticker') {
            const ok = hapusStickerCmd(sha)
            if (!ok) {
                await msg.react('❌').catch(() => {})
                return msg.reply('Stiker ini tidak terdaftar sebagai shortcut command.')
            }
            await msg.react('🗑️').catch(() => {})
            return msg.reply(`🗑️ Sticker command untuk \`${sha.slice(0, 12)}…\` dihapus.`)
        }

        const targetCmd = (msg.args ?? []).join(' ').trim()
        if (!targetCmd) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`Contoh: reply stiker lalu ketik \`${msg.prefix}addstickercmd menu\``)
        }

        const map = daftarStickerCmd()
        if (map[sha]) {
            await msg.react('⚠️').catch(() => {})
            return msg.reply(`Stiker ini sudah terdaftar untuk \`${map[sha]}\`. Hapus dulu pakai \`${msg.prefix}delstickercmd\`.`)
        }

        simpanStickerCmd(sha, targetCmd)
        await msg.react('✅').catch(() => {})
        return msg.reply(`✅ Stiker disimpan sebagai shortcut untuk command \`${targetCmd}\`.`)
    } catch (err) {
        if (debugAktif()) logError('stickercmd', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, cmd || 'addstickercmd', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['addstickercmd', 'delstickercmd', 'liststickercmd'],
        Alias: ['addcmdsticker', 'delcmdsticker', 'listcmdsticker'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕒𝕕𝕕𝕤𝕥𝕚𝕔𝕜𝕖𝕣𝕔𝕞𝕕', '', '❓ Mengelola Shortcut Command Menggunakan Stiker.'],
        proses: ['⏳ Sedang Memproses Sticker Command, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
