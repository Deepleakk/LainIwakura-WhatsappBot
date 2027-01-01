import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { aturSewa, hitungTanggalTambah, infoSewa } from '../../lib/handler/sewa.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const cmd = String(msg.command ?? '').toLowerCase()
    await msg.react('⏳').catch(() => {})
    try {
        const targetJid = msg.args.find((a) => /@g\.us$/i.test(a)) || msg.from
        if (!targetJid.endsWith('@g.us')) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Gunakan di dalam grup atau sertakan JID grup (`123@g.us`).')
        }
        const argNonJid = msg.args.filter((a) => a !== targetJid)

        let g = getGroup(targetJid)
        if (!g) {
            try { await fetchGroupInfo(msg.client, targetJid) } catch {}
            g = getGroup(targetJid)
        }

        if (cmd === 'delsewa' || cmd === 'hapussewa') {
            updateGroup(targetJid, { sewa: { berakhir: '', leave: false } })
            await msg.react('✅').catch(() => {})
            return msg.reply(`🗑️ Sewa grup \`${targetJid}\` dinonaktifkan (` + '`leave: false`' + `).`)
        }

        const durasi = argNonJid[0] || ''
        if (!durasi) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`Contoh: \`${msg.prefix}${cmd} 30d\` atau \`${msg.prefix}${cmd} permanen\``)
        }

        const st = infoSewa(g)
        const basis = (cmd === 'perpanjangsewa' || cmd === 'extendsewa') && st.endMs && st.endMs > Date.now()
            ? st.endMs
            : Date.now()
        const berakhir = hitungTanggalTambah(basis, durasi)
        if (!berakhir) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Format durasi tidak valid: \`${durasi}\`. Contoh: \`7d\`, \`30d\`, \`12h\`, \`permanen\`.`)
        }

        aturSewa(targetJid, { berakhir, leave: true })
        await msg.react('✅').catch(() => {})
        return msg.reply(
            berakhir === 'permanen'
                ? `♾️ Sewa grup \`${targetJid}\` diatur menjadi *Permanen*.`
                : `✅ Sewa grup \`${targetJid}\` ${cmd.startsWith('perpanjang') ? 'diperpanjang' : 'diaktifkan'} hingga *${new Date(berakhir).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}*.`
        )
    } catch (err) {
        if (debugAktif()) logError('addsewa', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, cmd || 'addsewa', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['addsewa', 'delsewa', 'perpanjangsewa'],
        Alias: ['hapussewa', 'extendsewa'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕒𝕕𝕕𝕤𝕖𝕨𝕒', '', '❓ Mengelola Masa Sewa Bot Untuk Grup Tertentu.'],
        proses: ['⏳ Sedang Memperbarui Data Sewa, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
