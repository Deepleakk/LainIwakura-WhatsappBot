import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { withRetry } from '../../lib/function/retry.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { dlApi as teraboxDl } from '../../lib/scraper/terabox-dl.js'

const MAX_KIRIM = 64 * 1024 * 1024

const isUrl = (u) => /^https?:\/\/([\w-]+\.)*(terabox|1024tera|mirrobox|4funbox|teraboxapp)\.(com|app|net|cc)\//i.test(String(u ?? ''))

const HUMAN = (n) => (!n ? '-' : n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`)

function buatCaption({ nama, size, dlink, total }) {
    return captionDownloader('Terabox', [
        ['Title', nama],
        ['Size', size],
        ['Total File', total ?? '-'],
        ['Url', dlink || '']
    ])
}

async function run(msg, helper) {
    const url = (msg.args ?? []).join(' ').trim()
    if (!isUrl(url)) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})

    try {
        const res = await withRetry(() => teraboxDl(url, { probe: true }), { delayMs: 1500, label: 'teraboxdl info' }).catch(() => null)
        const head = res?.[0]
        const d = res?.[1]?.data

        if (!d || !d.files || !d.files.length) {
            throw new Error(head?.response || 'Gagal mengambil data dari link TeraBox tersebut.')
        }

        const files = d.files.filter((f) => !f.isDir)
        if (!files.length) {
            await msg.react('⚠️').catch(() => {})
            return msg.reply(helper.kosong.join('\n'))
        }

        const file = files[0]
        const nama = file.name || 'terabox-file'
        const size = file.sizeBytes ? HUMAN(file.sizeBytes) : file.sizeText || '-'
        const dlink = file.dlink

        if (!dlink) {
            await msg.react('⚠️').catch(() => {})
            return msg.reply([
                buatCaption({ nama, size, dlink: '', total: d.totalFiles }),
                '',
                helper.tanpaDlink[0]
            ].join('\n'))
        }

        const captionAwal = buatCaption({ nama, size, dlink, total: d.totalFiles })

        if (file.sizeBytes && file.sizeBytes > MAX_KIRIM) {
            await msg.react('✅').catch(() => {})
            return msg.reply([captionAwal, '', `File Melewati Batas WhatsApp (${HUMAN(MAX_KIRIM)})`, dlink].join('\n'))
        }

        const buf = await withRetry(() => fetchBin(dlink, { timeout: 180000 }), { delayMs: 1500, label: 'teraboxdl download' })
        if (!buf?.length) throw new Error('File hasil unduhan kosong, 0 byte')

        if (buf.length > MAX_KIRIM) {
            await msg.react('✅').catch(() => {})
            return msg.reply([captionAwal, '', `File Melewati Batas WhatsApp (${HUMAN(buf.length)})`, dlink].join('\n'))
        }

        const caption = buatCaption({ nama, size: HUMAN(buf.length), dlink, total: d.totalFiles })
        await msg.client.message.send(msg.from, {
            type: 'document',
            media: buf,
            mimetype: 'application/octet-stream',
            fileName: nama,
            caption
        }, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('teraboxdl', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'teraboxdl', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['teraboxdl'],
        Alias: ['terabox', 'tbdl', 'tb'],
        Category: ['downloader'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕥𝕖𝕣𝕒𝕓𝕠𝕩𝕕𝕝',
            '',
            '❓ Gunakan ;;teraboxdl <link> Untuk Mengunduh File TeraBox'
        ],
        kosong: ['⚠️ Folder TeraBox Kosong Atau Hanya Berisi Sub Folder.'],
        tanpaDlink: ['⚠️ Link Unduhan Tidak Tersedia, Butuh Cookie Login TeraBox.'],
        proses: ['⏳ Sedang Mengunduh File TeraBox, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}