import {
    daftarReactCmd, simpanReactCmd, hapusReactCmd
} from '../../lib/handler/cmd-shortcut.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const cmd = String(msg.command ?? '').toLowerCase()
    await msg.react('⏳').catch(() => {})
    try {
        if (cmd === 'listreactcmd' || cmd === 'listcmdreact') {
            const map = daftarReactCmd()
            const entri = Object.entries(map)
            if (!entri.length) {
                await msg.react('ℹ️').catch(() => {})
                return msg.reply('📭 Daftar react command masih kosong.')
            }
            const baris = entri.map(([em, c], i) => `${i + 1}. ${em} → \`${c}\``)
            await msg.react('📋').catch(() => {})
            return msg.reply(`📋 *Daftar React Command (${entri.length})*\n\n${baris.join('\n')}`)
        }

        const emoji = String(msg.args?.[0] ?? '').trim()
        if (!emoji) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`Contoh: \`${msg.prefix}${cmd} 🗿${cmd.startsWith('add') ? ' menu' : ''}\``)
        }

        if (cmd === 'delreactcmd' || cmd === 'delcmdreact') {
            const ok = hapusReactCmd(emoji)
            if (!ok) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`Reaction ${emoji} tidak terdaftar sebagai shortcut command.`)
            }
            await msg.react('🗑️').catch(() => {})
            return msg.reply(`🗑️ React command untuk ${emoji} dihapus.`)
        }

        const targetCmd = (msg.args ?? []).slice(1).join(' ').trim()
        if (!targetCmd) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`Contoh: \`${msg.prefix}addreactcmd 🗿 menu\``)
        }

        simpanReactCmd(emoji, targetCmd)
        await msg.react('✅').catch(() => {})
        return msg.reply(`✅ Reaction ${emoji} disimpan sebagai shortcut untuk command \`${targetCmd}\`.`)
    } catch (err) {
        if (debugAktif()) logError('reactcmd', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, cmd || 'addreactcmd', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['addreactcmd', 'delreactcmd', 'listreactcmd'],
        Alias: ['addcmdreact', 'delcmdreact', 'listcmdreact'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕒𝕕𝕕𝕣𝕖𝕒𝕔𝕥𝕔𝕞𝕕', '', '❓ Mengelola Shortcut Command Menggunakan Emoji Reaction.'],
        proses: ['⏳ Sedang Memproses React Command, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
