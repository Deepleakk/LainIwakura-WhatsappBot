import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    validasiKodeCmd, pathCmd, cariEntri, reloadCmd, kerangkaCmd,
    hapusCmd, tulisCmd, bacaCmd, namaAman, diDalamCommands,
    ambilKodeDariMsg
} from '../../lib/function/cmd-file.js'
import { uploadMedia, fieldMedia } from '../../lib/function/proto-media.js'

const FILE_INI = 'commands/owner/cmdmanage.js'

/** Ambil KODE dari pesan owner (3 jalur: langsung / reply teks / reply dokumen). */
async function ambilDokumen(msg) {
    try {
        return await ambilKodeDariMsg(msg)
    } catch (err) {
        return { ok: false, reason: `kode gagal dibaca: ${err.message}` }
    }
}

async function run(msg, helper) {
    const cmd = String(msg.command ?? '').toLowerCase()
    const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
    const nama = namaAman(args[0] ?? '')

    try {
        if (cmd === 'strukturcmd') {
            const kategori = nama && cariEntri(nama)?.meta?.Category?.[0]
                ? String(cariEntri(nama).meta.Category[0])
                : 'tools'
            const kerangka = kerangkaCmd(nama || 'contoh', kategori)
            await msg.react('📄').catch(() => {})
            return msg.reply(
                `\`\`\`js\n${kerangka}\n\`\`\``
            )
        }

        if (cmd === 'getcmd') {
            if (!nama) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`contoh: ${msg.prefix}getcmd namaCommand`)
            }
            const entri = cariEntri(nama)
            if (!entri?.path) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`Command *${nama}* Tidak Ditemukan`)
            }
            const kode = bacaCmd(entri.path)
            const namaFile = basename(entri.path)
            await msg.react('📄').catch(() => {})
            try {
                const up = await uploadMedia(msg.client, Buffer.from(kode, 'utf8'), {
                    type: 'document',
                    mimetype: 'text/plain'
                })
                const isi = fieldMedia(up, {
                    fileName: namaFile,
                    mimetype: 'text/plain',
                    pageCount: 0
                })
                await msg.client.message.send(msg.from, { documentMessage: isi }, msg.opsiReply())
            } catch (err) {
                if (debugAktif()) logError('getcmd-upload', err)
                await msg.reply('```js\n' + String(kode).slice(0, 60000) + '\n```')
            }
            return msg.reply(`📄 Kode *${nama}* → \`${namaFile}\` · ${String(kode).length} karakter`)
        }

        if (cmd === 'delcmd') {
            if (!nama) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`contoh: ${msg.prefix}delcmd namaCommand`)
            }
            const entri = cariEntri(nama)
            if (!entri?.path) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`Command *${nama}* Tidak Ditemukan`)
            }
            if (!diDalamCommands(entri.path) || entri.path.endsWith(FILE_INI)) {
                await msg.react('⛔').catch(() => {})
                return msg.reply('File Ini Tidak Boleh Dihapus Dari Chat')
            }
            hapusCmd(entri.path)
            await reloadCmd()
            await msg.react('🗑️').catch(() => {})
            return msg.reply(`command *${nama}* dihapus`)
        }

        const butuh = cmd === 'replacecmd' ? 'replacecmd' : 'addcmd'
        if (!nama) {
            await msg.react('❓').catch(() => {})
            return msg.reply(
                `contoh: ${msg.prefix}${butuh} namaCommand (kode bisa langsung / reply teks / reply dokumen .js)`
            )
        }

        const entriLama = cariEntri(nama)
        if (butuh === 'addcmd' && entriLama) {
            await msg.react('⚠️').catch(() => {})
            return msg.reply(`command *${nama}* sudah ada — pakai ${msg.prefix}replacecmd`)
        }
        if (butuh === 'replacecmd' && !entriLama?.path) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`command *${nama}* belum ada — pakai ${msg.prefix}addcmd`)
        }

        const dok = await ambilDokumen(msg)
        if (!dok.ok) {
            await msg.react('❓').catch(() => {})
            return msg.reply(dok.reason)
        }

        const cek = validasiKodeCmd(dok.kode, nama)
        if (!cek.ok) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`kode ditolak: ${cek.reason}`)
        }

        const path = butuh === 'replacecmd'
            ? entriLama.path
            : pathCmd(cek.kategori, cek.nama)

        if (butuh === 'addcmd' && existsSync(path)) {
            await msg.react('⚠️').catch(() => {})
            return msg.reply(`file ${cek.kategori}/${cek.nama}.js sudah ada — pakai ${msg.prefix}replacecmd`)
        }

        tulisCmd(path, dok.kode)
        await reloadCmd()

        const aktif = cariEntri(cek.meta.Name[0])
        await msg.react(aktif ? '✅' : '⚠️').catch(() => {})
        return msg.reply(
            aktif
                ? `${butuh === 'addcmd' ? 'command baru' : 'command diganti'}: *${cek.meta.Name[0]}* (${cek.kategori})\n` +
                  `sumber kode: ${dok.sumber}\ncommand aktif`
                : `file tertulis (${cek.kategori}/${cek.nama}.js) tapi command belum kedaftar — cek meta.Name`
        )
    } catch (err) {
        if (debugAktif()) logError('cmdmanage', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, cmd || 'cmdmanage', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['addcmd', 'delcmd', 'replacecmd', 'strukturcmd', 'getcmd'],
        Alias: ['newcmd'],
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
            '⌘ cmdmanage',
            '',
            '❓ Kelola command langsung dari chat: addcmd · replacecmd · delcmd · strukturcmd · getcmd',
            '❓ Kode boleh dikirim langsung di pesan, reply pesan teks, atau reply dokumen .js/.txt',
            '❓ strukturcmd ngasih kerangka format command yang benar',
            '📌 Contoh: <prefix>getcmd menu',
            '📌 Contoh: <prefix>strukturcmd namacmd',
            '📌 Contoh: <prefix>addcmd namacmd (sambil reply dokumen kodenya)'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
