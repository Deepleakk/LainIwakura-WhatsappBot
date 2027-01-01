import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup } from '../../lib/handler/groupfetch.js'
import { tutupAbsen } from '../../lib/handler/absen.js'
import { findByNumber } from '../../lib/handler/lid-cache.js'
import { fetchBinary } from '../../lib/function/net-v4.js'

const MAKS_FOTO = 10

async function run(msg, helper) {
    try {
        const sesi = tutupAbsen(msg.from)
        if (!sesi) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply('Tidak Ada absen yang kebuka')
        }
        const hadir = sesi.hadir ?? []
        if (!hadir.length) {
            await msg.react('📋').catch(() => {})
            return msg.reply(`📋 *${sesi.nama}* ditutup · Tidak Ada yang hadir`)
        }

        const data = []
        for (const [i, h] of hadir.entries()) {
            let foto = null
            if (i < MAKS_FOTO) {
                try {
                    const jid = `${h.num}@s.whatsapp.net`
                    const pp = await msg.client.profile?.getProfilePicture?.(jid, 'image')
                    const url = typeof pp === 'string' ? pp : (pp?.url ?? '')
                    if (url) foto = await fetchBinary(url).catch(() => null)
                } catch { }
            }
            const namaTampil = h.nama || findByNumber(h.num)?.name || h.num
            data.push({
                title: `${i + 1}. ${namaTampil}`,
                brand: 'hadir',
                price: `https://wa.me/${h.num}`,
                url: `https://wa.me/${h.num}`,
                ...(foto?.length ? { image: foto } : {})
            })
        }

        const rich = (await import('../../lib/function/richforward.js')).RichForward
            ? new (await import('../../lib/function/richforward.js')).RichForward(msg.client, { title: `📋 ${sesi.nama}` })
            : null
        if (rich) {
            rich.addProduct(data)
            rich.addText(`📋 *${sesi.nama}* ditutup ${sesi.tutup}\n👥 ${hadir.length} peserta hadir`)
            await rich.send(msg.from, msg.opsiReply ? msg.opsiReply() : {})
        } else {
            await msg.reply(`📋 *${sesi.nama}*\n${hadir.map((h, i) => `${i + 1}. ${h.nama || h.num}`).join('\n')}`)
        }
        await msg.react('📋').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('stopabsen', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'stopabsen', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['stopabsen'],
        Alias: ['tutupabsen', 'endabsen'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 stopabsen',
            '',
            '\u2753 Gunakan ;;stopabsen Untuk Menutup Sesi Absen'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
