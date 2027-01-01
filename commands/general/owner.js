import { getOwnerNumbers } from '../../lib/handler/owner-store.js'
import { findByNumber } from '../../lib/handler/lid-cache.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const esc = (s) => String(s).replace(/([\\;,])/g, '\\$1').replace(/\n/g, ' ')

function buatVcard(num) {
    const name = esc(String(findByNumber(num)?.name || '').trim()) || `Owner ${num}`
    return [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `N:;${name};;;`,
        `FN:${name}`,
        `TEL;type=cell;type=voice;waid=${num}:${num}`,
        'END:VCARD'
    ].join('\n')
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const ownerNums = getOwnerNumbers()
        if (!ownerNums.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.kosong.join('\n'))
        }

        const vcards = ownerNums.map(buatVcard)
        await msg.client.message.send(msg.from, {
            contactsArrayMessage: {
                displayName: `Owner (${ownerNums.length})`,
                contacts: vcards.map((vcard) => ({ vcard }))
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('owner', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'owner', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['owner'],
        Alias: ['owners', 'creator'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Mengambil Daftar Owner, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Daftar Owner Berhasil Dikirim.'],
        kosong: ['⚠️ Belum Ada Owner Terdaftar.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}