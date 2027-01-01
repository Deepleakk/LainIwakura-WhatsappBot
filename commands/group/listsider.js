import { daftarSiderGrup, MIN_SIDER_MS } from '../../lib/handler/sider.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const siders = daftarSiderGrup(msg.from, MIN_SIDER_MS)
        if (!siders.length) {
            await msg.react('✅').catch(() => {})
            return msg.reply('✨ Tidak ada sider (> 12 jam tidak aktif) di grup ini.')
        }
        const mentions = siders.map((s) => `${s.lid}@lid`)
        const baris = siders.map((s, i) => `${i + 1}. @${s.lid} — ${s.durasiText}`)
        await msg.react('👻').catch(() => {})
        return msg.reply(
            `👻 *Daftar Sider (> 12 Jam): ${siders.length} Orang*\n\n${baris.join('\n')}`,
            { mentions }
        )
    } catch (err) {
        if (debugAktif()) logError('listsider', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'listsider', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['listsider'],
        Alias: ['sider', 'ceksider'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕝𝕚𝕤𝕥𝕤𝕚𝕕𝕖𝕣', '', '❓ Menampilkan Daftar Anggota Yang Tidak Aktif (> 12 Jam).'],
        proses: ['⏳ Sedang Memeriksa Daftar Sider, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
