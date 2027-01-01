import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup } from '../../lib/handler/groupfetch.js'
import { cropLandscape, kirimLinkPreview } from '../../lib/function/linkpreview.js'
import { pathAset } from '../../lib/function/asset.js'

const LINK = (code) => `https://chat.whatsapp.com/${code}`

async function ambilSubject(msg) {
    try {
        const metaGrup = await msg.client.group.queryGroupMetadata(msg.from)
        const subjek = String(metaGrup?.subject ?? metaGrup?.Subject ?? '').trim()
        if (subjek) return subjek
    } catch {}
    return String(getGroup(msg.from)?.Subject ?? '').trim() || 'Grup'
}

function buatThumb() {
    try {
        return cropLandscape(readFileSync(pathAset('landscape3')))
    } catch {
        return null
    }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const code = await msg.client.group.queryInviteCode(msg.from)
        if (!code) throw new Error('invite code kosong dari server')

        const subject = await ambilSubject(msg)
        const link = LINK(code)
        const thumb = await buatThumb()

        const teks = [
            `🔗 ${link}`,
            `📜 ${subject}`,
            '',
            'Undangan Grup WhatsApp, Berlaku Sekitar 3 Hari'
        ].join('\n')

        const hasil = await kirimLinkPreview(msg.client, msg.from, {
            url: link,
            teks,
            title: subject,
            description: 'Undangan Grup WhatsApp, Ketuk Untuk Bergabung',
            thumbnail: thumb,
            previewType: 1,
            sendOptions: msg.opsiReply()
        })

        if (!hasil) throw new Error('link preview undangan gagal dikirim')
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('linkgc', err)
        await msg.react('❌').catch(() => {})
        const alasan = String(err?.message ?? err ?? '').split('\n')[0].slice(0, 160)
        await msg.reply(
            debugAktif()
                ? balasError(msg, 'linkgc', err)
                : [helper.galat[0], alasan || helper.galat[1]].join('\n')
        ).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['linkgc'],
        Alias: ['gclink', 'linkgrup'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕝𝕚𝕟𝕜𝕘𝕔',
            '',
            '❓ Gunakan ;;linkgc Untuk Mengambil Tautan Undangan Grup'
        ],
        proses: ['⏳ Sedang Mengambil Tautan Undangan, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}