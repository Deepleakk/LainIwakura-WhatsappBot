import { stickerLy } from '@itsliaaa/starforge'
import { getStickerDefaults } from '../../lib/function/sticker.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

function extractPacks(res) {
    let list = []
    if (Array.isArray(res)) list = res
    else if (Array.isArray(res?.stickerPacks)) list = res.stickerPacks
    else if (Array.isArray(res?.data)) list = res.data
    return list.filter(Boolean)
}

function packStickers(pack) {
    if (Array.isArray(pack?.resourceFiles) && pack.resourceFiles.length) {
        const prefix = String(pack.resourceUrlPrefix || '')
        return pack.resourceFiles.map((f) => {
            const name = typeof f === 'string' ? f : (f?.url || f?.name || f?.file || '')
            if (!name) return ''
            if (/^https?:\/\//i.test(name)) return name
            return prefix ? prefix.replace(/\/?$/, '/') + name.replace(/^\//, '') : name
        }).filter(Boolean)
    }
    const raw = pack?.stickers || pack?.files || pack?.images || pack?.data || []
    const arr = Array.isArray(raw) ? raw : Object.values(raw || {})
    return arr.map((s) => (typeof s === 'string' ? s : (s?.url || s?.image || s?.imageUrl || s?.downloadUrl || ''))).filter(Boolean)
}

async function ambilUrlStiker(pack, q) {
    let urls = packStickers(pack)
    if (!urls.length && (pack?.id || pack?.url || pack?.packId)) {
        try {
            const { getStickerPack } = await import('@itsliaaa/starforge')
            const full = await withRetry(() => getStickerPack.detail(pack.id || pack.url || pack.packId), { delayMs: 1000, label: 'stickerly pack' })
            urls = packStickers(full && typeof full === 'object' ? (full.stickerPack || full) : {})
        } catch {}
    }
    if (!urls.length) throw new Error(`stiker di pack "${q}" kosong atau tidak bisa diunduh`)
    return urls
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const q = (msg.args ?? []).join(' ').trim()
        if (!q) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const res = await withRetry(() => stickerLy(q), { delayMs: 1000, label: 'stickerly search' })
        const packs = extractPacks(res)
        if (!packs.length) throw new Error(`pack "${q}" tidak ditemukan`)

        const pack = packs[0]
        const packName = pack?.name || pack?.title || q
        const urls = await ambilUrlStiker(pack, q)
        const max = Math.min(urls.length, 10)

        await msg.reply(helper.proses[0].replace('<pack>', packName).replace('<jumlah>', String(max)))

        const defaults = getStickerDefaults()
        if (typeof msg.client.sendStickerPack !== 'function') {
            throw new Error('sendStickerPack tidak tersedia')
        }

        await msg.client.sendStickerPack(msg.from, urls.slice(0, max), msg.key, {
            name: `${defaults.packname}: ${q}`,
            publisher: defaults.author || packName,
            description: packName
        })

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('stickerly', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'stickerly', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'stickerly run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['stickerly'],
        Alias: ['stickerlysearch', 'sly'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕤𝕥𝕚𝕔𝕜𝕖𝕣𝕝𝕪', '', '❓ Mencari Paket Stiker Dari Stickerly.'],
        proses: ['⏳ Sedang Mengunduh Paket "<pack>" Sebanyak <jumlah> Stiker, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}