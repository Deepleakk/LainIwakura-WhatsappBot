import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { withRetry } from '../../lib/function/retry.js'
import { captionDownloader } from '../../lib/function/caption-downloader.js'
import { dl as mediafireDl } from '../../lib/scraper/mediafire-dl.js'

const MAX_KIRIM = 64 * 1024 * 1024

const isUrl = (u) => /^https?:\/\/([\w-]+\.)*mediafire\.com\//i.test(String(u ?? ''))

const HUMAN = (n) => (!n ? '-' : n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`)

function buatCaption(d, url) {
    return captionDownloader('Mediafire', [
        ['Title', String(d?.filename || 'File').trim()],
        ['Size', HUMAN(d?.sizeBytes) || d?.size || '-'],
        ['Type', d?.mime || 'application/octet-stream'],
        ['Url', url]
    ])
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const url = (msg.args ?? []).join(' ').trim()
        if (!isUrl(url)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const res = await withRetry(() => mediafireDl(url), { delayMs: 1200, label: 'mediafiredl info' }).catch(() => null)
        const head = res?.[0]
        const d = res?.[1]?.data
        if (!d?.downloadUrl) {
            throw new Error(head?.status && head.status !== 200
                ? `scraper gagal ${head.status} ${head.response ?? 'unknown'}`
                : 'hasil kosong, link tidak valid atau kedaluwarsa')
        }

        const nama = String(d.filename || 'file').trim() || 'file'
        const mime = d.mime || 'application/octet-stream'
        const caption = buatCaption(d, url)

        const buf = await withRetry(() => fetchBin(d.downloadUrl), { delayMs: 1200, label: 'mediafiredl file' })
        if (!buf?.length) throw new Error('file kosong, CDN mengembalikan 0 byte')

        if (buf.length > MAX_KIRIM) {
            await msg.reply([caption, '', `File ${HUMAN(buf.length)} Melewati Batas WhatsApp`, d.downloadUrl].join('\n'))
        } else {
            await msg.client.message.send(msg.from, {
                type: 'document',
                media: buf,
                mimetype: mime,
                fileName: nama,
                caption
            }, msg.opsiReply())
        }

        if (debugAktif()) {
            logError('[mediafiredl]', JSON.stringify({
                jid: msg.from,
                nama,
                bytes: buf.length,
                mode: buf.length > MAX_KIRIM ? 'link' : 'doc'
            }))
        }
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('mediafiredl', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'mediafiredl', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['mediafiredl'],
        Alias: ['mf', 'mfdl', 'mediafire'],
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
            '⌘ 𝕞𝕖𝕕𝕚𝕒𝕗𝕚𝕣𝕖𝕕𝕝',
            '',
            '❓ Gunakan ;;mediafiredl <link> Untuk Mengunduh File MediaFire'
        ],
        proses: ['⏳ Sedang Mengunduh File MediaFire, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}