import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const NEGARA = {
    cecanindo: 'indonesia',
    cecanindonesia: 'indonesia',
    cecankorea: 'korea',
    cecanjapan: 'japan',
    cecanjepang: 'japan',
    cecanchina: 'china',
    cecanvietnam: 'vietnam',
    cecanthailand: 'thailand'
}

const VALID = ['indonesia', 'korea', 'japan', 'china', 'vietnam', 'thailand']

async function run(msg, helper) {
    const cmd = String(msg.command ?? '').toLowerCase()
    const arg = String(msg.args?.[0] ?? '').toLowerCase()
    const negara = NEGARA[cmd] ?? (VALID.includes(arg) ? arg : 'indonesia')

    await msg.react('⏳').catch(() => {})
    try {
        const res = await axios.get(`https://api.siputzx.my.id/api/r/cecan/${negara}`, {
            responseType: 'arraybuffer',
            timeout: 25000
        })
        const buf = Buffer.from(res.data)
        if (!buf?.length || buf.length < 100) throw new Error('Gambar kosong dari server cecan.')
        const label = negara.charAt(0).toUpperCase() + negara.slice(1)
        await msg.client.message.send(msg.from, {
            type: 'image',
            media: buf,
            mimetype: 'image/jpeg',
            caption: `🌸 *Cecan ${label}*`
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('cecan', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, cmd || 'cecan', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: [
            'cecanindo', 'cecankorea', 'cecanjapan',
            'cecanchina', 'cecanvietnam', 'cecanthailand'
        ],
        Alias: ['cecan', 'cecanindonesia', 'cecanjepang'],
        Category: ['random'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕔𝕖𝕔𝕒𝕟',
            '',
            '❓ Mengirim Foto Cecan Acak.',
            '📌 Pilihan: cecanindo, cecankorea, cecanjapan, cecanchina, cecanvietnam, cecanthailand'
        ],
        proses: ['⏳ Sedang Mengambil Foto, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
