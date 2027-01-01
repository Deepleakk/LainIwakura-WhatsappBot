import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const BATAS_PESAN = 200

export function idBelumDibaca(records) {
    const ids = []
    const sudah = new Set()
    for (const rec of Array.isArray(records) ? records : []) {
        if (!rec || rec.fromMe !== false) continue
        const id = String(rec.id ?? '').trim()
        if (!id || sudah.has(id)) continue
        sudah.add(id)
        ids.push(id)
    }
    return ids
}

async function run(msg, helper) {
    try {
        const client = msg.client
        const gudang = client?.stores?.messages
        if (!gudang?.listByThread) throw new Error('message store Tidak Tersedia di client ini')
        if (!client?.message?.sendReceipt) throw new Error('client.message.sendReceipt Tidak Tersedia')

        const records = await gudang.listByThread(msg.from, BATAS_PESAN)
        const ids = idBelumDibaca(records)

        if (!ids.length) {
            await msg.react('🤷').catch(() => {})
            return msg.reply('tidak ada pesan yang perlu dibaca di chat ini')
        }

        await client.message.sendReceipt(msg.from, ids, { type: 'read' })

        await msg.react('✅').catch(() => {})
        return msg.reply(`${ids.length} pesan ditandai dibaca ✅`)
    } catch (err) {
        logError('read', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'read', err))
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['read'],
        Alias: ['bacalah', 'readall'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 read',
            '',
            '\u2753 Gunakan ;;read Untuk Menandai Semua Pesan Sudah Dibaca'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
