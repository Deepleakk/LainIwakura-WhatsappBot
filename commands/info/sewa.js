import { getGroup } from '../../lib/handler/groupfetch.js'
import { infoSewa } from '../../lib/handler/sewa.js'
import { formatDurasiAfk } from '../../lib/handler/afk.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const DAFTAR_HARGA = [
    '💎 *Daftar Harga Sewa Bot*',
    '',
    '• 7 Hari — Hubungi Owner',
    '• 30 Hari — Hubungi Owner',
    '• Permanen — Hubungi Owner',
    '',
    `Cek sisa sewa grup: \`;;sisasewa\``
]

async function run(msg, helper) {
    const cmd = String(msg.command ?? '').toLowerCase()
    await msg.react('⏳').catch(() => {})
    try {
        if (cmd === 'sewa' || cmd === 'listsewa' || cmd === 'hargasewa') {
            await msg.react('✅').catch(() => {})
            return msg.reply(DAFTAR_HARGA.join('\n'))
        }

        const targetJid = msg.args.find((a) => /@g\.us$/i.test(a)) || msg.from

        if (!targetJid.endsWith('@g.us')) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Gunakan di dalam grup atau sertakan JID grup (`123@g.us`).')
        }
        const g = getGroup(targetJid)
        const st = infoSewa(g)
        await msg.react('✅').catch(() => {})
        if (!st.leave) {
            return msg.reply('ℹ️ Sewa grup ini sedang *tidak dibatasi* (`leave: false`).')
        }
        if (st.permanen) {
            return msg.reply('♾️ Sewa grup ini berstatus *Permanen*.')
        }
        if (st.expired) {
            return msg.reply(`⚠️ Masa sewa grup ini sudah *habis* sejak ${new Date(st.endMs).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}.`)
        }
        return msg.reply(`⏳ *Sisa Sewa Grup:* ${formatDurasiAfk(st.sisaMs)}\n📅 Berakhir: ${new Date(st.endMs).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`)
    } catch (err) {
        if (debugAktif()) logError('sewa', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, cmd || 'sewa', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['sewa', 'sisasewa'],
        Alias: ['listsewa', 'hargasewa', 'ceksewa'],
        Category: ['info'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕤𝕖𝕨𝕒', '', '❓ Menampilkan Daftar Harga Sewa Dan Sisa Masa Sewa Grup.'],
        proses: ['⏳ Sedang Memeriksa Data Sewa, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
