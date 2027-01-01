/**
 * imagepoll.js — POLL BERGAMBAR (image poll) ala WA Web.
 *
 * Struktur (dari paste "sendImagePoll"):
 *  1. PARENT: `pollCreationMessageV3` + `pollContentType = IMAGE`,
 *     options[{ optionName, optionHash }] + messageContextInfo.messageSecret.
 *     optionHash = sha256( hex(sha256(nama)) + base64(fileSha256 gambar) )
 *  2. ANAK (satu per opsi): `pollCreationOptionImageMessage.message.imageMessage`
 *     + messageContextInfo.messageAssociation { parentMessageKey, associationType: MEDIA_POLL }.
 *  3. Stanza butuh node <meta>:
 *       parent: contenttype="image"
 *       anak  : message_association_type="media_poll"
 *     → dipasang oleh lib/handler/patch-zapo.js (PATCH-ZAPO-IMGPOLL).
 */
import { createHash, randomBytes } from 'node:crypto'
import { jalankanSharp } from '../media/sharp-pool.js'
import { appendFileSync } from 'node:fs'
import { getConfig } from './session-config.js'
import { logError } from "./log.js"

// MEDIA_POLL = 7, PollContentType.IMAGE = 2 (lihat proto zapo)
export const ASSOC_MEDIA_POLL = 7
export const POLL_CONTENT_IMAGE = 2
export const MAX_OPSI = 12
export const MIN_OPSI = 2

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// META POLLIMG — SATU-SATUNYA varian yang dipakai: v2 = gaya fork baileys
// (generateWAMessageFromImagePoll). Terbukti dirender WA (tes owner 2026-10-22).
// v1/v3/v4/v5/v6 DIBUANG atas permintaan owner ("sisanya apus aja, pake v2 yg
// udah pasti work"). Kalau suatu saat perlu eksperimen lagi, tambahin varian
// baru di sini + flag globalThis.__ZAPO_POLLIMG — JANGAN balikin knob ke user.
//   - parent TANPA contenttype
//   - anak (pesan opsi) TANPA meta media_poll
//   - type anak 'text' (bukan 'media')
export const META_POLLIMG = { contenttype: false, assoc: false, type: 'text' }

/** diag terakhir per chat (buat `.pollimg diag`) */
const diagStore = new Map()

export function ambilDiag(jid) {
    return diagStore.get(String(jid)) ?? null
}

const hexPendek = (u8, n = 16) => (u8 ? Buffer.from(u8).toString('hex').slice(0, n) : null)

/** cari node `<message>` terakhir di rawOut (rawOut juga nampung iq/ack) */
export function nodePesanTerakhir(client) {
    const raw = client?.rawOut
    if (!Array.isArray(raw)) return null
    for (let i = raw.length - 1; i >= 0; i--) {
        const node = raw[i]?.node ?? raw[i]
        if (node?.tag === 'message') return node
    }
    return null
}

/** ringkas BinaryNode keluar biar kebaca di log: tag, attrs, anak, khusus <meta> */
export function ringkasNode(entry) {
    const node = entry?.node ?? entry
    if (!node) return null
    const kids = Array.isArray(node.content) ? node.content.filter((c) => c && c.tag) : []
    return {
        tag: node.tag,
        attrs: node.attrs,
        childTags: kids.map((c) => c.tag),
        meta: kids.filter((c) => c.tag === 'meta').map((c) => c.attrs),
        payloadBytes: kids.reduce((n, c) => n + (typeof c.content === 'string' ? c.content.length : Array.isArray(c.content) ? 0 : 0), 0)
    }
}

function diagOn() {
    return getConfig()?.ConfigBot?.Settings?.PollImgDiag !== false
}

// diag ditulis ke file khusus biar gampang di-grep tanpa nyari di log umum
const DIAG_FILE = './database/log/pollimg-diag.log'

function tulisDiag(entry) {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry })
    try {
        appendFileSync(DIAG_FILE, line + '\n')
    } catch { /* folder ga ada → biarin, console masih ada */ }
    logError('[pollimg-diag]', line)
}

/** optionHash persis seperti WA Web: sha256( sha256hex(nama) + base64(fileSha256) ) → hex */
export function hashOpsi(nama, fileSha256) {
    const inner = createHash('sha256').update(String(nama ?? '')).digest('hex')
    const b64 = Buffer.from(fileSha256 ?? []).toString('base64')
    return createHash('sha256').update(inner + b64).digest('hex')
}

/** proses + upload satu gambar → { nama, imageMessage, optionHash } */
export async function siapkanOpsi(client, { nama, buffer, mimetype = 'image/jpeg' }) {
    if (!buffer?.length) throw new Error(`gambar "${nama}" kosong`)
    // normalisasi biar WA mau render (max 1200px, jpeg) — libvips jalan di
    // proses anak pool; dimensi hasil dibawa balik sekalian, ga perlu metadata()
    const { buffer: img, width, height } = await jalankanSharp('sharp.jpegNormalize', {
        buffer, maxWidth: 1200, maxHeight: 1200, quality: 85, flatten: false
    })
    const up = await client.message.upload(img, { type: 'image', mimetype: 'image/jpeg' })
    if (!up?.fileSha256) throw new Error(`upload gambar "${nama}" gagal`)
    const imageMessage = {
        url: up.url,
        directPath: up.directPath,
        mediaKey: up.mediaKey,
        fileSha256: up.fileSha256,
        fileEncSha256: up.fileEncSha256,
        fileLength: up.fileLength,
        mediaKeyTimestamp: Math.floor(Date.now() / 1000),
        mimetype: 'image/jpeg',
        width,
        height
    }
    return { nama: String(nama), imageMessage, optionHash: hashOpsi(nama, up.fileSha256) }
}

/** proto parent poll bergambar */
export function bangunPollGambar(judul, opsi, { selectable = 1 } = {}) {
    return {
        pollCreationMessageV3: {
            name: String(judul ?? ''),
            selectableOptionsCount: Math.max(1, Math.min(Number(selectable) || 1, opsi.length || 1)),
            options: opsi.map((o) => ({ optionName: o.nama, optionHash: o.optionHash })),
            pollContentType: POLL_CONTENT_IMAGE
        },
        messageContextInfo: { messageSecret: randomBytes(32) }
    }
}

/** proto anak (gambar per opsi) yang nempel ke parent via association */
export function bangunAnakPoll(parentKey, imageMessage) {
    return {
        messageContextInfo: {
            messageAssociation: {
                parentMessageKey: parentKey,
                associationType: ASSOC_MEDIA_POLL
            }
        },
        pollCreationOptionImageMessage: { message: { imageMessage } }
    }
}

/**
 * Kirim poll bergambar: parent dulu, lalu tiap anak opsi (dengan jeda kecil).
 * @returns {Promise<{ parentKey:object, jumlah:number }>}
 */
export async function kirimPollGambar(client, jid, { judul, opsi }, { delayMs = 200 } = {}) {
    const sebelum = globalThis.__ZAPO_POLLIMG
    globalThis.__ZAPO_POLLIMG = META_POLLIMG // v2 = fork baileys (satu-satunya)
    try {
        return await kirimPollGambarInti(client, jid, { judul, opsi }, { delayMs })
    } finally {
        globalThis.__ZAPO_POLLIMG = sebelum
    }
}

async function kirimPollGambarInti(client, jid, { judul, opsi }, { delayMs = 200 } = {}) {
    const diag = diagOn()
    const rec = { jid, judul, meta: META_POLLIMG, mulai: new Date().toISOString(), parent: null, anak: [] }
    diagStore.set(String(jid), rec)

    const kirim = async (label, proto, extra = {}) => {
        const res = await client.message.send(jid, proto)
        const rawNode = nodePesanTerakhir(client)
        const node = ringkasNode(rawNode)
        const info = {
            label,
            id: res?.id,
            attempts: res?.attempts,
            ack: res?.ack ?? null,
            ackNode: res?.ackNode?.attrs ?? null,
            node,
            ...extra
        }
        info.saya = rawNode?.attrs?.from ?? null
        info.metaOk = !!(node?.meta && node.meta.length)
        if (diag) {
            tulisDiag(info)
            if (!info.metaOk) tulisDiag({ step: 'WARNING', label, pesan: 'node <message> ga ketemu / <meta> kosong — patch zapo mungkin ga ke-load' })
        }
        return { res, info, rawNode }
    }

    const parent = bangunPollGambar(judul, opsi)
    const ringkasOpsi = opsi.map((o) => ({
        nama: o.nama,
        hash: String(o.optionHash).slice(0, 12),
        img: {
            bytes: o.imageMessage?.fileLength,
            sha256: hexPendek(o.imageMessage?.fileSha256),
            encSha256: hexPendek(o.imageMessage?.fileEncSha256),
            keyLen: o.imageMessage?.mediaKey?.length,
            mimetype: o.imageMessage?.mimetype,
            w: o.imageMessage?.width,
            h: o.imageMessage?.height
        }
    }))
    if (diag) {
        tulisDiag({
            step: 'payload',
            judul,
            pollContentType: parent.pollCreationMessageV3.pollContentType,
            selectable: parent.pollCreationMessageV3.selectableOptionsCount,
            secretLen: parent.messageContextInfo?.messageSecret?.length,
            opsi: ringkasOpsi
        })
    }
    rec.payload = { judul, opsi: ringkasOpsi }

    const { res: resParent, info: infoParent, rawNode } = await kirim('parent', parent)
    rec.parent = infoParent
    // di GRUP, message key WAJIB bawa participant (jid/lid pengirim) — tanpa ini
    // anak-anak poll ga bisa nyambung ke parent & poll-nya ga nongol.
    const saya = rawNode?.attrs?.from
        ?? client?.auth?.credentials?.meLid
        ?? client?.auth?.credentials?.meJid
        ?? null
    const isGrup = String(jid).endsWith('@g.us')
    const parentKey = {
        remoteJid: jid,
        fromMe: true,
        id: resParent?.id,
        ...(isGrup && saya ? { participant: saya } : {})
    }
    if (diag) tulisDiag({ step: 'parentKey', isGrup, saya, parentKey })

    for (let i = 0; i < opsi.length; i++) {
        if (i) await sleep(delayMs)
        const { info } = await kirim(`anak-${i + 1}`, bangunAnakPoll(parentKey, opsi[i].imageMessage), {
            opsi: opsi[i].nama,
            parentId: parentKey.id
        })
        rec.anak.push(info)
    }
    rec.selesai = new Date().toISOString()
    return { parentKey, jumlah: opsi.length }
}
