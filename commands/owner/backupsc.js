import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { susunBackup, zipValid, ukuranTeks } from '../../lib/function/backupsc.js'
import { uploadMedia, fieldMedia } from '../../lib/function/proto-media.js'

const AKAR_PROYEK = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

const dua = (n) => String(n).padStart(2, '0')

function stempelWaktu(d = new Date()) {
    return `${d.getFullYear()}${dua(d.getMonth() + 1)}${dua(d.getDate())}-` +
        `${dua(d.getHours())}${dua(d.getMinutes())}${dua(d.getSeconds())}`
}

async function run(msg, helper) {
    if (globalThis.__backupscBerjalan) {
        await msg.react('⏳').catch(() => {})
        return msg.reply('⏳ backup masih jalan, tunggu ini kelar dulu')
    }
    globalThis.__backupscBerjalan = true
    let zipTersimpan = ''
    let terkirim = false

    await msg.react('⏳').catch(() => {})

    try {
        const hasil = await susunBackup(AKAR_PROYEK)

        if (!zipValid(hasil.zip)) throw new Error('ZIP hasil backup tidak valid, dibatalkan.')

        const namaFile = `backupsc-${stempelWaktu()}.zip`
        const dirTmp = join(AKAR_PROYEK, 'tmp')
        await mkdir(dirTmp, { recursive: true })
        zipTersimpan = join(dirTmp, namaFile)
        await writeFile(zipTersimpan, hasil.zip)

        const buffer = await readFile(zipTersimpan)
        if (!zipValid(buffer)) throw new Error('File ZIP di tmp/ rusak (magic/EOCD tidak cocok).')

        const up = await uploadMedia(msg.client, buffer, {
            type: 'document',
            mimetype: 'application/zip'
        })

        const pengirim = msg.senderLid
            ? `${msg.senderLid}@lid`
            : (msg.sender || (msg.senderNumber ? `${msg.senderNumber}@s.whatsapp.net` : ''))

        const isi = fieldMedia(up, {
            fileName: namaFile,
            mimetype: 'application/zip',
            pageCount: 0,
            ...(pengirim ? { contextInfo: { mentionedJid: [pengirim] } } : {})
        })
        await msg.client.message.send(msg.from, { documentMessage: isi }, msg.opsiReply())
        terkirim = true

        const dilewati = hasil.dilewati.length + hasil.folderDilewati.length
        const daftarLewat = [
            ...hasil.dilewati.slice(0, 4).map(d => `  — ${d.path} (${d.alasan})`),
            ...hasil.folderDilewati.slice(0, 4).map(d => `  — ${d.path}/ (${d.alasan})`)
        ]
        const ringkas = [
            '✅ *BACKUP SOURCE CODE* terkirim',
            `file: *${hasil.berkas.length}*`,
            `ukuran sumber: *${ukuranTeks(hasil.totalUkuran)}*`,
            `ukuran ZIP: *${ukuranTeks(hasil.ukuranZip)}*`,
            `dilewati: *${dilewati}* (file: ${hasil.dilewati.length}, folder: ${hasil.folderDilewati.length})`,
            `nama: \`${namaFile}\``,
            ...(daftarLewat.length ? ['', ...daftarLewat] : [])
        ].join('\n')

        await msg.react('✅').catch(() => {})
        return msg.reply(ringkas)
    } catch (err) {
        if (debugAktif()) logError('backupsc', err)
        await msg.react('❌').catch(() => {})
        return msg.reply(balasError(msg, 'backupsc', err)).catch(() => {})
    } finally {
        if (terkirim && zipTersimpan) await unlink(zipTersimpan).catch(() => {})
        globalThis.__backupscBerjalan = false
    }
}

export async function command() {
    const data = {
        Name: ['backupsc'],
        Alias: ['bsc', 'backupsource'],
        Category: ['owner'],
        Token: 0,
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 backupsc',
            '',
            '❓ Mencadangkan Basis Data',
            '📌 Contoh: <prefix>backupsc [jumlah]'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
