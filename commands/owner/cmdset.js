import { writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { commands as registry } from '../../lib/handler/commandLoader.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { PETA_CMDSET, ambilCommand, terapkan } from '../../lib/function/cmdmeta.js'

const NILAI_ON = ['on', 'true', '1', 'yes', 'ya']
const NILAI_OFF = ['off', 'false', '0', 'no', 'nggak']

function lihatState(msg, nama) {
    const amb = ambilCommand(registry, nama)
    if (!amb.ok) return msg.reply(amb.reason)
    const m = amb.entry.meta ?? {}
    const yn = (v) => (v ? 'ON' : 'OFF')
    return msg.reply([
        `⚙️ *Status Command: ${nama}*`,
        `File: ${basename(amb.entry.path)}`,
        `Active: ${yn(m.Active)}`,
        `Owner: ${yn(m.Owner)}`,
        `Admin: ${yn(m.Admin)}`,
        `Premium: ${yn(m.Premium)}`,
        `onlyGroup: ${yn(m.onlyGroup)}`,
        `onlyPrivate: ${yn(m.onlyPrivate)}`,
        `Token: ${Number(m.Token ?? 0)}`,
        `Category: ${(m.Category ?? []).join(', ') || '-'}`
    ].join('\n'))
}

async function run(msg, helper) {
    const cmd = String(msg.command ?? '').toLowerCase()
    const args = (msg.args ?? []).map((v) => String(v).trim()).filter(Boolean)
    const prefix = msg.prefix || ''

    if (cmd === 'cmdinfo' || cmd === 'cmdstate') {
        if (!args[0]) return msg.reply(helper.help.join('\n'))
        return lihatState(msg, args[0].toLowerCase().replace(/\.js$/, ''))
    }

    const peta = PETA_CMDSET[cmd]
    if (!peta) return msg.reply(helper.help.join('\n'))
    if (!args[0]) return msg.reply([`⚠️ Butuh Nama Command`, ...helper.help].join('\n'))
    const nama = args[0].toLowerCase().replace(/\.js$/, '')

    let daftar = []
    if (peta.khusus) {
        daftar = peta.khusus.map(([field, value]) => ({ field, value }))
    } else if (peta.jenis === 'bool') {
        const raw = (args[1] ?? 'on').toLowerCase()
        if (![...NILAI_ON, ...NILAI_OFF].includes(raw)) {
            return msg.reply(`Nilai ${args[1]} Tidak Dikenal, Gunakan on/off`)
        }
        daftar = [{ field: peta.field, value: NILAI_ON.includes(raw) }]
    } else if (peta.jenis === 'angka') {
        const n = parseInt(args[1], 10)
        if (!Number.isFinite(n) || n < 0) return msg.reply('token harus angka ≥ 0')
        daftar = [{ field: peta.field, value: n }]
    } else if (peta.jenis === 'array') {
        const kategori = args.slice(1)
        if (!kategori.length) return msg.reply(`butuh minimal 1 kategori · contoh: \`${prefix}cmdsetcategory play search\``)
        daftar = [{ field: peta.field, value: kategori, array: true }]
    }

    const amb = ambilCommand(registry, nama)
    if (!amb.ok) return msg.reply(amb.reason)

    const hasil = terapkan(amb.src, daftar)
    if (!hasil.ok) return msg.reply(`${nama}: ${hasil.reason}`)

    try {
        writeFileSync(amb.entry.path, hasil.content)
    } catch (err) {
        if (debugAktif()) logError('cmdset', err)
        return msg.reply(balasError(msg, 'cmdset', err))
    }
    for (const d of daftar) amb.entry.meta[d.field] = d.value

    return msg.reply(
        `⚙️ ${nama}: ${hasil.ringkas}\n` +
        `ditulis ke ${basename(amb.entry.path)} · awet walau reload/restart`
    )
}

export async function command() {
    const data = {
        Token: 0,
        Name: [
            'cmdsetpremium', 'cmdsetowner', 'cmdsetadmin', 'cmdsetmember',
            'cmdsettoken', 'cmdsetcategory', 'cmdsetactive', 'cmdsetonlygroup',
            'cmdsetonlyprivate', 'cmdinfo', 'cmdstate'
        ],
        Alias: [],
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
            '\u2318 cmdset',
            '',
            '❓ Mengubah Command Meta',
            '📌 Contoh: <prefix>cmdset <command> <field> <nilai>',
            '\ud83d\udccb Field: Token, Active, Owner, Admin, Premium, onlyGroup, onlyPrivate'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
