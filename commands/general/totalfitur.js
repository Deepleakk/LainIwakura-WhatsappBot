import { commands as cmdRegistry } from '../../lib/handler/commandLoader.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { kontenEventInvite, nodeEventInvite, UKURAN_EVENT_PREVIEW } from '../../lib/handler/replytype.js'
import { thumbLandscape } from '../../lib/handler/catetype.js'

function hitungFitur(registry) {
    const seen = new Set()
    let total = 0
    for (const [, cmd] of registry) {
        const m = cmd?.meta
        if (!m || seen.has(m)) continue
        seen.add(m)
        if (m.Active === false) continue
        for (const name of (m.Name || [])) if (name) total++
    }
    return total
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const total = hitungFitur(cmdRegistry)
        const thumbnail = await thumbLandscape(UKURAN_EVENT_PREVIEW.w, UKURAN_EVENT_PREVIEW.h)
        const konten = await kontenEventInvite(`${total} Commands In This Bot`, {
            judul: 'Total',
            deskripsi: `${total} Commands In This Bot`,
            thumbnail,
            expired: true
        })
        await msg.client.message.send(msg.from, konten, {
            ...msg.opsiReply(),
            customNodes: nodeEventInvite()
        })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('totalfitur', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'totalfitur', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['totalfitur'],
        Alias: ['totalfeature', 'fitur'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Menghitung Total Fitur, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Total Fitur Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}