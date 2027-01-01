import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { cleanId, isLidJid, findByLid } from '../../lib/handler/lid-cache.js'
import { daftarPesan, decodePesan, teksSingkat } from '../../lib/handler/lastchat.js'
import { toJs } from './crm.js'

const jam = (ms) => new Date(Number(ms) || Date.now())
    .toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false })

const ambilNomor = (jid) => {
    const id = cleanId(jid)
    if (!id) return '?'
    if (isLidJid(jid)) return findByLid(id)?.number ?? id
    return id
}

function simpanPetaListing(chatJid, msgId, rows) {
    if (!msgId || !Array.isArray(rows)) return
    if (!globalThis.__lastchatMap) globalThis.__lastchatMap = new Map()
    globalThis.__lastchatMap.set(`${chatJid}:${msgId}`, rows)
    if (globalThis.__lastchatMap.size > 50) {
        const pertama = globalThis.__lastchatMap.keys().next().value
        if (pertama) globalThis.__lastchatMap.delete(pertama)
    }
}

function cariDariListing(msg, nomor) {
    const qId = msg.quoted?.id ?? msg.quoted?.key?.id ?? ''
    if (qId && globalThis.__lastchatMap?.has(`${msg.from}:${qId}`)) {
        const cached = globalThis.__lastchatMap.get(`${msg.from}:${qId}`)
        if (cached[nomor - 1]) return cached[nomor - 1]
    }
    const qText = String(msg.quoted?.text ?? '')
    const reBaris = new RegExp(`^#${nomor}\\s+(\\d{2}[.:]\\d{2})\\s+([^:]+):\\s*(.*)$`, 'm')
    const m = reBaris.exec(qText)
    const semua = daftarPesan(msg.from, { limit: 200 })
    if (m) {
        const [, waktuStr, siapaStr, cuplikan] = m
        const targetSiapa = siapaStr.trim()
        const normJam = waktuStr.replace(':', '.')
        const cocok = semua.find((r) => {
            const j = jam(r.waktu).replace(':', '.')
            const s = r.fromMe ? 'bot' : ambilNomor(r.senderJid)
            return j === normJam && s === targetSiapa
        })
        if (cocok) return cocok
    }
    return semua[nomor - 1] ?? null
}

async function run(msg, helper) {
    try {
        const { proto } = await import('zapo-js')
        const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
        const mentah = args.join(' ').toLowerCase()

        const aksiMatch = /^(?:-)?(list|l|send|s|relay|r)\b/.exec(mentah)
        const aksi = aksiMatch?.[1] ?? 'list'
        const angka = Number((/(\d+)/.exec(mentah) ?? [])[1] ?? 0)

        const jidReply = msg.quoted?.sender ?? msg.quoted?.key?.participant ?? ''
        const adalahListing = /^🗂️\s*\*\d+\s+pesan terakhir/m.test(String(msg.quoted?.text ?? ''))
        const fokusReply = !!jidReply && /^(list|l)$/.test(aksi) && !adalahListing
        const senderJid = fokusReply ? jidReply : ''

        if (/^(list|l)$/.test(aksi)) {
            const limit = Math.max(1, Math.min(50, angka || 10))
            const rows = daftarPesan(msg.from, { limit, senderJid })
            if (!rows.length) {
                await msg.react('❌').catch(() => {})
                return msg.reply('Tidak Ada Pesan Di Basis Data Untuk Chat Ini')
            }
            const baris = rows.map((r, i) => {
                const m = decodePesan(proto, r.bytes) ?? {}
                const siapa = r.fromMe ? 'bot' : ambilNomor(r.senderJid)
                return `#${i + 1} ${jam(r.waktu)} ${siapa}: ${teksSingkat(m) || '(kosong)'}`
            })
            await msg.react('🗂️').catch(() => {})
            const terkirim = await msg.reply(
                `🗂️ *${limit} pesan terakhir*${fokusReply ? ` dari ${ambilNomor(jidReply)}` : ''}\n` +
                baris.join('\n') +
                `\n\nsend: \`${msg.prefix}lastchat s:#1\` · relay: \`r:#1\``
            )
            const sentId = terkirim?.key?.id ?? terkirim?.id ?? ''
            if (sentId) simpanPetaListing(msg.from, sentId, rows)
            return terkirim
        }

        const nomor = Number((/#(\d+)/.exec(mentah) ?? [])[1] ?? angka) || 0
        if (!nomor) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`kasih id pesan · contoh \`${msg.prefix}lastchat s:#1\``)
        }

        const rec = cariDariListing(msg, nomor)
        if (!rec) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Pesan #${nomor} Tidak Ada Di Basis Data Chat Ini`)
        }
        const isi = decodePesan(proto, rec.bytes)
        if (!isi) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Payload Pesan #${nomor} Tidak Bisa Di-Decode`)
        }

        if (/^(send|s)$/.test(aksi)) {
            await msg.client.message.send(msg.from, isi, {})
            await msg.react('✅').catch(() => {})
            return
        }

        if (/^(relay|r)$/.test(aksi)) {
            const kode = `client.message.send(${JSON.stringify(msg.from)}, ${toJs(isi)})`
            await msg.react('📡').catch(() => {})
            return msg.reply(
                `📡 *relay #${nomor}* ${jam(rec.waktu)} ${rec.fromMe ? 'bot' : ambilNomor(rec.senderJid)}\n` +
                '```js\n' + kode.slice(0, 3500) + '\n```'
            )
        }

        await msg.react('❓').catch(() => {})
        return msg.reply(`pakai: \`${msg.prefix}lastchat l:10\` · \`s:#1\` · \`r:#1\``)
    } catch (err) {
        if (debugAktif()) logError('lastchat', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'lastchat', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['lastchat'],
        Alias: ['lc', 'chatlog'],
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
            '\u2318 lastchat',
            '',
            '❓ Menampilkan Chat Terakhir',
            '📌 Contoh: <prefix>lastchat [jumlah]'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
