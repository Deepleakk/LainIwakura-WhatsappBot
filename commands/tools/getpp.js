import { readFileSync } from 'node:fs'
import { getProfilePictureBuffer } from '../../lib/handler/getpp.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { cleanId, findByLid } from '../../lib/handler/lid-cache.js'
import { pathAset } from '../../lib/function/asset.js'

function tentukanTarget(msg) {
    const mentionedJid = msg.event?.message?.extendedTextMessage?.contextInfo?.mentionedJid ?? []
    const arg = (msg.args?.[0] ?? '').trim()

    if (mentionedJid.length) {
        const targetJid = mentionedJid[0]
        return { targetJid, label: cleanId(targetJid) }
    }

    const digit = arg.replace(/\D/g, '')
    if (digit.length >= 6) {
        return { targetJid: `${digit}@s.whatsapp.net`, label: digit }
    }

    if (msg.quoted?.sender) {
        return { targetJid: msg.quoted.sender, label: cleanId(msg.quoted.sender) }
    }

    return {
        targetJid: msg.senderBare || `${msg.senderNumber}@s.whatsapp.net`,
        label: msg.senderNumber || 'Sendiri'
    }
}

function kandidatJid(targetJid) {
    const kandidat = [targetJid]
    const bare = cleanId(targetJid)
    if (/^\d+$/.test(bare)) kandidat.push(`${bare}@s.whatsapp.net`)
    const resolved = findByLid(bare)?.number
    if (resolved) kandidat.push(`${resolved}@s.whatsapp.net`)
    return kandidat
}

function mimeFoto(buf) {
    if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png'
    if (buf[0] === 0x52 && buf[8] === 0x57) return 'image/webp'
    return 'image/jpeg'
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const { targetJid, label } = tentukanTarget(msg)
        if (!targetJid) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        let buf = null
        for (const cand of kandidatJid(targetJid)) {
            buf = await getProfilePictureBuffer(msg.client, cand).catch(() => null)
            if (buf?.length) break
        }

        if (!buf) {
            await msg.react('🫥').catch(() => {})
            return msg.client.message.send(msg.from, {
                type: 'image',
                media: readFileSync(pathAset('shuffle1')),
                mimetype: 'image/jpeg',
                caption: `⚠️ *${label}* Memakai Foto Profil Default Atau Disembunyikan.`
            }, msg.opsiReply()).catch(() => msg.reply(helper.defaultPp[0]))
        }

        if (!buf.length) throw new Error('buffer foto profil kosong')

        await msg.client.message.send(msg.from, {
            type: 'image',
            media: buf,
            mimetype: mimeFoto(buf),
            caption: `🖼️ Foto Profil: *@${label}*`
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('getpp', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'getpp', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['getpp'],
        Alias: ['pp', 'ppuser', 'getspp'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕘𝕖𝕥𝕡𝕡', '', '❓ Mengambil Foto Profil Pengguna Lain.', '❓ Contoh: ⌘ Getpp Tag, Nomor, Atau Reply Pesan.'],
        defaultPp: ['⚠️ Foto Profil Default Atau Disembunyikan.'],
        proses: ['⏳ Sedang Mengambil Foto Profil, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}