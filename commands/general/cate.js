import { getConfig } from '../../lib/handler/session-config.js'
import { kategoriDisembunyikan, nsfwBoleh } from '../../lib/handler/nsfw.js'
import { kumpulkanKategori } from '../../lib/handler/kategori.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { cateTypeAktif, renderCateType } from '../../lib/handler/catetype.js'

async function run(msg, helper) {
    const config = getConfig()
    await msg.react('⏳').catch(() => {})
    try {
        const nsfw = nsfwBoleh(msg)
        const cats = kumpulkanKategori(nsfw)
        const daftar = Object.keys(cats).sort()
        const want = (msg.args?.[0] ?? '').trim().toLowerCase()

        if (!want) {
            await msg.react('❌').catch(() => {})
            return msg.reply([...helper.help, '', `${helper.daftarKategori} ${daftar.join(', ')}`].join('\n'))
        }
        if (kategoriDisembunyikan(want, nsfw)) {
            await msg.react('🔞').catch(() => {})
            return msg.reply(`${helper.kategoriNsfw} ${want} · ${msg.prefix}nsfw on`)
        }

        const list = cats[want]
        if (!list) {
            await msg.react('❌').catch(() => {})
            return msg.reply([`${helper.kategoriTiada} ${want}`, `${helper.daftarKategori} ${daftar.join(', ')}`].join('\n'))
        }

        const title = want.charAt(0).toUpperCase() + want.slice(1)
        const cmds = [...new Set(list)].sort().map((n) => `${msg.prefix}${n}`)
        const design = cateTypeAktif()
        const hasil = await renderCateType(design, {
            client: msg.client,
            kategori: want,
            title,
            jumlah: new Set(list).size,
            daftarCmd: cmds,
            botName: config?.ConfigBot?.Bot?.Name || 'Bot',
            prefix: msg.prefix
        })

        if (hasil) {
            if (String(design) === '3') {
                await msg.client.message.send(msg.from, hasil.konten, { ...msg.opsiReply(), ...hasil.options })
            } else {
                await msg.client.message.send(msg.from, hasil.konten, { ...msg.opsiReply(), ...hasil.options })
            }
            await msg.react('✅').catch(() => {})
            return
        }

        await msg.reply(`📂 *${title}* (${new Set(list).size} Command)\n\n${cmds.join('\n')}`)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('cate', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'cate', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['cate'],
        Alias: ['kategori', 'category', 'cat'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕔𝕒𝕥𝕖', '', '❓ Menampilkan Daftar Command Dalam Satu Kategori.'],
        subKategori: ['Contoh: ⌘ Cate Tools'],
        proses: ['⏳ Sedang Mengambil Daftar Command, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Daftar Command Berhasil Ditampilkan.'],
        kategoriKosong: ['⚠️ Kategori Belum Dipilih!'],
        daftarKategori: 'Kategori Tersedia:',
        kategoriNsfw: '⚠️ Kategori Nonaktif Di Grup Ini:',
        kategoriTiada: '⚠️ Kategori Tidak Ditemukan:',
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}