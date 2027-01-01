import { shot } from '../../lib/scraper/microlink-shot.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const VIEWPORT = {
    desktop: { width: 1366, height: 768 },
    tablet: { width: 820, height: 1180 },
    mobile: { width: 390, height: 844 }
}
const DEVICES = Object.keys(VIEWPORT)

export function parseSswebArgs(args = []) {
    const list = (args ?? []).map((v) => String(v ?? '').trim()).filter(Boolean)
    if (!list.length) return { device: null, url: '' }
    const kandidat = list[0].toLowerCase()
    if (DEVICES.includes(kandidat) && list.length >= 2) {
        return { device: kandidat, url: list.slice(1).join(' ') }
    }
    return { device: null, url: list.join(' ') }
}

export function rapikanUrl(url = '') {
    const u = String(url ?? '').trim()
    if (!u) return ''
    if (/^https?:\/\//i.test(u)) return u
    return `https://${u.replace(/^\/+/, '')}`
}

async function run(msg, helper) {
    const { device, url } = parseSswebArgs(msg.args)
    const target = rapikanUrl(url)
    if (!target) return msg.reply(helper.help.join('\n'))

    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const opsi = device ? { viewport: VIEWPORT[device] } : {}
        const buf = await shot(target, device ?? 'desktop', opsi)
        if (!buf?.length) throw new Error('screenshot kosong')

        const mode = device ? `${device} ${VIEWPORT[device].width}x${VIEWPORT[device].height}` : 'desktop preset'
        if (debugAktif()) logError('[ssweb]', JSON.stringify({ url: target, device: mode, bytes: buf.length }))

        await msg.client.message.send(msg.from, {
            type: 'image',
            media: buf,
            mimetype: 'image/png',
            caption: `🖼️ *Screenshot* — ${mode}\n${target}`
        }, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('ssweb', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'ssweb', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ssweb'],
        Alias: ['screenshot', 'ss', 'sspage', 'webshot'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕤𝕤𝕨𝕖𝕓', '', '❓ Mengambil Tangkapan Layar Sebuah Situs Web.', '❓ Contoh: ⌘ Ssweb Tautan Situs', '❓ Pilihan Viewport: Desktop, Mobile, Tablet'],
        proses: ['⏳ Sedang Mengambil Tangkapan Layar, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}