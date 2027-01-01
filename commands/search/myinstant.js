import { readFileSync } from 'node:fs'
import { search as miSearch } from '../../lib/scraper/myinstant-search.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'
import { withRetry } from '../../lib/function/retry.js'
import { pathAset } from '../../lib/function/asset.js'

const MI_REF = 'https://www.myinstants.com/'
const MAX_SEND = 5
const MI_MP3 = /^https?:\/\/[\w.-]*myinstants\.com\/.*\.mp3(\?|$)/i
const LANDSCAPES = () => ['landscape1', 'landscape2', 'landscape3'].map(pathAset)

const trunc = (t, n = 55) => (String(t ?? '').length > n ? String(t).slice(0, n - 1) + '…' : t)

async function kirimAudio(msg, url) {
    const buf = await withRetry(() => fetchBin(url, { referer: MI_REF }), {
        delayMs: 1000,
        label: 'myinstants mp3'
    })
    if (!buf?.length) throw new Error('mp3 kosong atau gagal diunduh')
    await msg.client.message.send(msg.from, {
        type: 'audio',
        media: buf,
        mimetype: 'audio/mpeg',
        ptt: false
    }, msg.opsiReply())
}

async function buatHeader(query, jumlah) {
    try {
        const daftar = LANDSCAPES()
        const acak = daftar[Math.floor(Math.random() * daftar.length)]
        const jpegThumbnail = await jalankanSharp('sharp.thumbCover', {
            buffer: readFileSync(acak),
            width: 300,
            height: 170,
            quality: 80
        })
        return {
            hasMediaAttachment: true,
            locationMessage: {
                jpegThumbnail,
                name: '--- 「 Myinstants 」 ---',
                address: `"${query}" — ${jumlah} Sound`
            }
        }
    } catch {
        return null
    }
}

function buatDaftar(prefix, query, top) {
    return {
        interactiveMessage: {
            body: { text: `🔊 *Myinstants* — "${query}"\n${top.length} Sound · Pilih Soundnya:` },
            footer: { text: 'Lain Iwakura Bot' },
            nativeFlowMessage: {
                messageVersion: 1,
                buttons: [{
                    name: 'single_select',
                    buttonParamsJson: JSON.stringify({
                        title: 'Pilih Sound',
                        sections: [{
                            title: `Hasil "${query}"`,
                            highlight_label: `${top.length} Sound`,
                            rows: top.map((r, i) => ({
                                header: '',
                                title: `${i + 1}. ${trunc(r.name)}`,
                                description: '🔊 Kirim Sound',
                                rowId: `${prefix}myinstant play ${r.mp3}`,
                                id: `${prefix}myinstant play ${r.mp3}`
                            }))
                        }]
                    })
                }]
            }
        }
    }
}

async function modePlay(msg, helper) {
    const url = (msg.args ?? []).slice(1).join(' ').trim()
    if (!MI_MP3.test(url)) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.playSalah.join('\n'))
    }
    await kirimAudio(msg, url)
    await msg.react('✅').catch(() => {})
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const sub = (msg.args?.[0] ?? '').toLowerCase()
        if (sub === 'play' || sub === 'get') return await modePlay(msg, helper)

        const raw = (msg.args ?? []).join(' ').trim()
        const [queryPart, countPart] = raw.split('|')
        const query = (queryPart ?? '').trim()
        const legacy = countPart !== undefined
            ? Math.min(MAX_SEND, Math.max(1, parseInt(countPart, 10) || 3))
            : 0

        if (!query) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const [res, body] = await withRetry(() => miSearch(query), { delayMs: 1500, label: 'myinstants search' })
        const list = Array.isArray(body?.data) ? body.data : []
        if (res?.status !== 200 || !list.length) {
            throw new Error(`Myinstants: ${res?.response ?? 'hasil kosong'} status ${res?.status ?? '?'}`)
        }

        const top = list.slice(0, MAX_SEND).filter((r) => r?.mp3)

        if (legacy) {
            let sent = 0
            for (const item of top.slice(0, legacy)) {
                try {
                    await kirimAudio(msg, item.mp3)
                    sent++
                } catch {}
            }
            if (!sent) throw new Error('semua mp3 gagal diunduh')
            await msg.react('✅').catch(() => {})
            return
        }

        const header = await buatHeader(query, top.length)
        const konten = buatDaftar(msg.prefix, query, top)
        if (header) konten.interactiveMessage = { header, ...konten.interactiveMessage }
        await msg.client.message.send(msg.from, konten, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('myinstant', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'myinstant', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'myinstant run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['myinstant'],
        Alias: ['myinstants', 'instant', 'sound'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕞𝕪𝕚𝕟𝕤𝕥𝕒𝕟𝕥', '', '❓ Mencari Sound Effect Myinstants.', '❓ Sub Command: Play. Contoh: ⌘ Myinstant Play Tautan MP3'],
        playSalah: ['⚠️ Perintah Play Membutuhkan Tautan MP3 Myinstants!'],
        proses: ['⏳ Sedang Mencari Sound Myinstants, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}