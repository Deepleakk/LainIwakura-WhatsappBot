import { createCanvas } from '@napi-rs/canvas'
import { getGroup, isGroupAdmin, updateGroup } from './groupfetch.js'
import { cleanId } from './lid-cache.js'
import { adminProtected } from './warnstore.js'
import { isBotItself } from './botself.js'
import { logError } from './log.js'

const CAPTHA_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const PENALTY_MS = 2 * 60 * 1000

export function deteksiDeviceDariId(id = '') {
    const s = String(id ?? '')
    if (/^3A.{18}$/.test(s)) return 'ios'
    if (/^3E.{20}$/.test(s)) return 'web'
    if (/^(.{21}|.{32})$/.test(s)) return 'android'
    if (/^(3F|.{18}$)/.test(s)) return 'desktop'
    return 'unknown'
}

export function apakahDeviceBot(msg) {
    const id = String(msg?.key?.id ?? '')
    const dev = deteksiDeviceDariId(id)
    if (dev === 'web' || dev === 'unknown') return { curiga: true, dev }
    const m = msg?.message ?? {}
    if (m.botInvokeMessage || m.botForwardedMessage) return { curiga: true, dev: 'bot' }
    if (msg?.event?.messageStubType === 0 && msg?.key?.id?.startsWith('3EB0')) return { curiga: true, dev: 'baileys' }
    return { curiga: false, dev }
}

function buatKode(len = 5) {
    let out = ''
    for (let i = 0; i < len; i++) out += CAPTHA_CHARS[Math.floor(Math.random() * CAPTHA_CHARS.length)]
    return out
}

function gambarCaptcha(kode) {
    const w = 360, h = 140
    const canvas = createCanvas(w, h)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    for (let i = 0; i < 14; i++) {
        ctx.strokeStyle = `rgba(${Math.floor(Math.random() * 140)},${Math.floor(Math.random() * 140)},${Math.floor(Math.random() * 180)},0.45)`
        ctx.lineWidth = 1.5 + Math.random() * 2
        ctx.beginPath()
        ctx.moveTo(Math.random() * w, Math.random() * h)
        ctx.bezierCurveTo(Math.random() * w, Math.random() * h, Math.random() * w, Math.random() * h, Math.random() * w, Math.random() * h)
        ctx.stroke()
    }
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    for (let i = 0; i < kode.length; i++) {
        const ch = kode[i]
        ctx.save()
        const x = 54 + i * 62
        const y = 70 + (Math.random() * 20 - 10)
        ctx.translate(x, y)
        ctx.rotate((Math.random() - 0.5) * 0.55)
        ctx.font = 'bold 42px sans-serif'
        ctx.fillStyle = `rgb(${20 + Math.floor(Math.random() * 80)},${20 + Math.floor(Math.random() * 80)},${90 + Math.floor(Math.random() * 140)})`
        ctx.fillText(ch, 0, 0)
        ctx.restore()
    }
    return canvas.toBuffer('image/png')
}

function tantanganMap() {
    if (!globalThis.__antibotChallenges) globalThis.__antibotChallenges = new Map()
    return globalThis.__antibotChallenges
}

export async function handleAntibot(msg) {
    if (!msg?.isGroup || msg.isOwner || msg.fromMe) return false
    if (isBotItself(msg.client, msg.senderBare, msg.senderLid)) return false
    const g = getGroup(msg.from)
    if (!g?.antibot) return false

    const map = tantanganMap()
    const keyUser = `${msg.from}:${cleanId(msg.senderLid || msg.senderBare)}`
    const ch = map.get(keyUser)

    if (ch && msg.quoted?.id === ch.sentId) {
        const devNow = deteksiDeviceDariId(msg.key?.id ?? '')
        if (devNow !== 'web' && devNow !== 'desktop' && devNow !== 'unknown') {
            await msg.reply('⚠️ Reply Pesan Ini Dari Browser!').catch(() => {})
            return true
        }
        const jawab = String(msg.body ?? '').trim().toUpperCase()
        if (jawab === ch.code) {
            clearTimeout(ch.timer)
            map.delete(keyUser)
            await msg.react('✅').catch(() => {})
            await msg.reply('✅ Verifikasi berhasil, kamu dinyatakan aman.').catch(() => {})
            return true
        }
        await msg.react('❌').catch(() => {})
        await msg.reply('❌ Kode captcha salah! Reply lagi pesan gambar dari browser dalam batas waktu.').catch(() => {})
        return true
    }

    if (ch) return false

    let isAdm = false
    try { isAdm = await isGroupAdmin(msg.client, msg.from, msg.senderLid, msg.senderBare) } catch {}
    if (adminProtected(g, isAdm)) return false

    const cek = apakahDeviceBot(msg)
    if (!cek.curiga) return false

    const code = buatKode(5)
    const img = gambarCaptcha(code)
    const tag = `@${cleanId(msg.senderLid || msg.senderBare)}`
    let sent = null
    try {
        sent = await msg.client.message.send(msg.from, {
            type: 'image',
            media: img,
            mimetype: 'image/png',
            caption: `🛡️ *ANTIBOT VERIFIKASI*\n${tag} terdeteksi memakai device mencurigakan (${cek.dev}).\n\nKetik ulang 5 huruf pada gambar di atas dengan *reply pesan ini langsung dari browser* dalam waktu 2 menit, atau kamu akan dikeluarkan.`,
            mentions: [msg.sender]
        }, { quote: msg.key, mentions: [msg.sender] })
    } catch (err) {
        logError('[antibot] kirim captcha gagal', err)
        return false
    }

    const sentId = sent?.key?.id ?? sent?.id ?? ''
    if (!sentId) return false

    const timer = setTimeout(async () => {
        if (!map.has(keyUser)) return
        map.delete(keyUser)
        try {
            await msg.client.message.send(msg.from, {
                extendedTextMessage: {
                    text: `👢 ${tag} gagal verifikasi antibot dalam 2 menit.`,
                    contextInfo: { mentionedJid: [msg.sender] }
                }
            }).catch(() => {})
            await msg.client.group.removeParticipants(msg.from, [msg.senderLid || msg.sender]).catch(() => {})
        } catch {}
    }, PENALTY_MS)

    map.set(keyUser, { code, sentId, timer, createdAt: Date.now() })
    return true
}
