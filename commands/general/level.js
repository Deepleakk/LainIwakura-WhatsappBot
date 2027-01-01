import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanId, expToNextLevel, getUserLevel, isLidJid, resolveLidToNumber } from '../../lib/handler/lid-cache.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { daftarShuffle, pathAset } from '../../lib/function/asset.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

// gambar shuffle diambil dari config.path (bukan hardcode nama file)
function randShuffle() {
    const list = daftarShuffle()
    return list[Math.floor(Math.random() * list.length)] || pathAset('shuffle1')
}

async function loadShuffleThumb() {
    try {
        const sharp = (await import('sharp')).default
        const buf = readFileSync(randShuffle())
        return await sharp(buf).resize(300, 300, { fit: 'cover' }).jpeg({ quality: 80 }).toBuffer()
    } catch {
        return null
    }
}

function normalize(raw) {
    let d = String(raw ?? '').replace(/[^0-9]/g, '')
    if (d.startsWith('0')) d = '62' + d.slice(1)
    return d.length >= 8 ? d : ''
}

async function resolveKey(msg) {
    const quoted = msg.quoted?.sender
    if (quoted) {
        if (isLidJid(quoted)) {
            const n = normalize(await resolveLidToNumber(msg.client, msg.from, quoted))
            return n || cleanId(quoted)
        }
        return normalize(quoted) || cleanId(quoted)
    }

    const rawArg = String(msg.args?.[0] ?? '').trim()
    if (rawArg) {
        const digits = rawArg.replace(/[^0-9]/g, '')
        if (digits.length >= 14) {
            const n = normalize(await resolveLidToNumber(msg.client, msg.from, digits + '@lid'))
            return n || digits
        }
        const n = normalize(rawArg)
        if (n) return n
    }

    return msg.senderNumber || msg.senderLid || msg.senderBare
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const key = await resolveKey(msg)
        const info = getUserLevel(key) || { level: 0, exp: 0 }
        const { level, exp } = info
        const needed = expToNextLevel(level, exp)
        const thumb = await loadShuffleThumb()

        await msg.client.message.send(msg.from, {
            orderMessage: {
                itemCount: level,
                status: 1,
                surface: 1,
                message: `You Are Now Level ${level}\n${needed} More EXP to Go To Level ${level + 1}`,
                orderTitle: 'Level',
                sellerJid: msg.from,
                token: key || '',
                totalAmount1000: exp,
                totalCurrencyCode: 'USD',
                ...(thumb ? { thumbnail: thumb } : {})
            }
        }, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('level', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'level', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['level'],
        Alias: ['lvl', 'xp'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕝𝕖𝕧𝕖𝕝', '', '❓ Menampilkan Level Dan EXP Pengguna.'],
        subTarget: ['Contoh: ⌘ Level — Reply Pesan, Tag, Atau Tulis Nomor.'],
        proses: ['⏳ Sedang Mengambil Data Level, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Data Level Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}