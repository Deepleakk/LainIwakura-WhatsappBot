import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

/**
 * uptiktok — upload video ke TikTok lewat Buffer API (buffer.com).
 *
 * Permintaan owner (2 Jan 2027): `.uptiktok <api keys buffer>` — "gabut aja".
 * Alur (docs resmi developers.buffer.com):
 *   1. GraphQL `account { organizations { id } }`  → org ID (buat metadata upload)
 *   2. POST bytes (video/FOTO) ke `uploads.buffer.com` → asset ID (tus, 1 request ≤100MB)
 *   3. GraphQL `channels(input: { organizationId })` → cari channel `service: tiktok`
 *   4. GraphQL `createPost` (schedulingType automatic, mode addToQueue) → post ID
 *
 * API key bisa ditempel tiap jalan (`<prefix>uptiktok <key> <caption>`) atau
 * disimpan sekali di config (`<prefix>uptiktok set <key>` → Settings.bufferapikey).
 */
const API_GQL = 'https://api.buffer.com'
const API_UPLOAD = 'https://uploads.buffer.com/uploads'
const BATAS_BYTES = 100 * 1024 * 1024 // batas Buffer: 1 request = 100MB

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64')
const potong = (s, n = 180) => String(s ?? '').slice(0, n)

/** Kirim query/mutation GraphQL ke api.buffer.com (Bearer key). */
async function gql(key, query) {
    const res = await fetch(API_GQL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ query })
    })
    if (!res.ok) throw new Error(`Buffer API HTTP ${res.status}`)
    const data = await res.json()
    if (Array.isArray(data.errors) && data.errors.length) {
        throw new Error(data.errors.map((e) => e.message).join(' | '))
    }
    return data.data ?? {}
}

/** Upload buffer video → asset Buffer (tus one-shot; PATCH cadangan kalau server minta). */
async function uploadVideo(key, buf, nama, orgId) {
    const header = {
        Authorization: `Bearer ${key}`,
        'Tus-Resumable': '1.0.0',
        'Content-Type': 'application/offset+octet-stream',
        'Upload-Length': String(buf.length),
        'Upload-Metadata': `filename ${b64(nama)},organizationId ${b64(orgId)}`
    }
    let res = await fetch(API_UPLOAD, { method: 'POST', headers: header, body: buf })
    if (!res.ok) throw new Error(`upload Buffer HTTP ${res.status}: ${potong(await res.text())}`)
    let isi = await res.text()
    let asset = null
    try { asset = isi ? JSON.parse(isi) : null } catch { asset = null }

    // Cadangan: kalau POST-nya dibaca sebagai "create" tus standar (body diabaikan),
    // lanjut PATCH body-nya ke URL Location yang dikasih server.
    if (!asset?.id) {
        const lokasi = res.headers.get('location')
        if (!lokasi) throw new Error(`upload Buffer balikin respon aneh: ${potong(isi) || '(kosong)'}`)
        res = await fetch(lokasi, { method: 'PATCH', headers: { ...header, 'Upload-Offset': '0' }, body: buf })
        if (!res.ok) throw new Error(`upload Buffer PATCH HTTP ${res.status}: ${potong(await res.text())}`)
        isi = await res.text()
        try { asset = JSON.parse(isi) } catch { asset = null }
    }
    if (!asset?.id) throw new Error(`upload Buffer gagal: ${potong(isi) || '(kosong)'}`)

    // Asset kadang masih `processing` — poll sampai ready (maks ~40 dtk).
    for (let i = 0; i < 8 && asset.status === 'processing'; i++) {
        await new Promise((r) => setTimeout(r, 5000))
        const d = await gql(key,
            `query { assets(input: { organizationId: ${JSON.stringify(orgId)}, ids: [${JSON.stringify(asset.id)}] }) { edges { node { id status } } } }`)
        asset = d.assets?.edges?.[0]?.node ?? asset
    }
    if (asset.status && asset.status !== 'ready') throw new Error(`asset Buffer status: ${asset.status}`)
    return asset
}

/** Cari channel TikTok di akun Buffer. */
async function cariChannelTiktok(key, orgId) {
    const data = await gql(key,
        `query { channels(input: { organizationId: ${JSON.stringify(orgId)} }) { id name displayName service } }`)
    const channels = Array.isArray(data.channels) ? data.channels : []
    const channel = channels.find((c) => String(c.service ?? '').toLowerCase().includes('tiktok'))
        || channels.find((c) => `${c.displayName ?? ''} ${c.name ?? ''}`.toLowerCase().includes('tiktok'))
    return { channel, channels }
}

/** Bikin post (antrean) — aset video ATAU foto (owner: foto juga harus bisa). */
async function buatPost(key, { text, channelId, assetId, foto = false }) {
    const media = foto
        ? `{ image: { id: ${JSON.stringify(assetId)} } }`
        : `{ video: { id: ${JSON.stringify(assetId)} } }`
    const q = `mutation { createPost(input: { text: ${JSON.stringify(text)}, channelId: ${JSON.stringify(channelId)}, schedulingType: automatic, mode: addToQueue, assets: [${media}] }) { ... on PostActionSuccess { post { id text } } ... on MutationError { message } } }`
    const data = await gql(key, q)
    const hasil = data.createPost
    if (!hasil) throw new Error('createPost balikin kosong')
    if (hasil.post?.id) return hasil.post
    throw new Error(hasil.message || 'createPost gagal')
}

function bacaKeyTersimpan() {
    return String(getConfig()?.ConfigBot?.Settings?.bufferapikey ?? '').trim()
}

async function run(msg, helper) {
    try {
        const arg0 = String(msg.args?.[0] ?? '')

        // .uptiktok set <apikey> → simpan di config biar nggak tempel terus
        if (arg0.toLowerCase() === 'set') {
            const kunci = String(msg.args?.[1] ?? '').trim()
            if (!kunci) {
                return msg.reply(
                    `❓ Simpan API Key Buffer Dulu Biar Nggak Perlu Tempel Tiap Kali.\n` +
                    `📌 Contoh: ${msg.prefix}uptiktok set 1a2b3c4d...`
                )
            }
            const cfg = getConfig()
            if (!cfg.ConfigBot) cfg.ConfigBot = {}
            if (!cfg.ConfigBot.Settings) cfg.ConfigBot.Settings = {}
            cfg.ConfigBot.Settings.bufferapikey = kunci
            saveConfig(cfg)
            return msg.reply('✅ API Key Buffer tersimpan di config (`bufferapikey`).')
        }

        // key: argumen pertama (kalau bentuknya key) ATAU yang sudah tersimpan
        let key = ''
        let sisa = msg.args.slice(0)
        if (/^[A-Za-z0-9._-]{16,}$/.test(arg0)) {
            key = arg0
            sisa = msg.args.slice(1)
        } else {
            key = bacaKeyTersimpan()
        }
        if (!key) {
            return msg.reply(
                `❓ API Key Buffer Belum Ada. Simpan Dulu Atau Tempel Saat Memanggil.\n` +
                `📌 Contoh: ${msg.prefix}uptiktok set 1a2b3c4d...\n` +
                `📌 Contoh: ${msg.prefix}uptiktok 1a2b3c4d... caption video`
            )
        }

        const target = msg.quoted || msg
        const tipe = Object.keys(target.message || {})
        const mimeDoc = target.message?.documentMessage?.mimetype ?? ''
        // Dukung FOTO juga (owner 2 Jan: "bisa foto juga ya") — imageMessage
        // ATAU document ber-mimetype image/*
        const foto = tipe.includes('imageMessage') || /^image\//.test(mimeDoc)
        const video = tipe.includes('videoMessage') || /^video\//.test(mimeDoc)
        if (!foto && !video) {
            return msg.reply(
                `❓ Reply *VIDEO / FOTO* Dulu, Lalu Kirim Command Ini.\n` +
                `📌 Contoh: ${msg.prefix}uptiktok caption post`
            )
        }
        const jenisLabel = foto ? 'Foto' : 'Video'

        await msg.react('⏳').catch(() => {})

        const buf = await target.download()
        if (!buf?.length) throw new Error(`${jenisLabel.toLowerCase()} gagal diunduh`)
        if (buf.length > BATAS_BYTES) {
            return msg.reply(`❌ ${jenisLabel} ${(buf.length / 1048576).toFixed(1)}MB — batas Buffer API 100MB.`)
        }

        const caption = sisa.join(' ').trim() ||
            String(target.text ?? target.message?.videoMessage?.caption ?? target.message?.imageMessage?.caption ?? '').trim()

        // 1. organization ID
        const acc = await gql(key, 'query { account { organizations { id name } } }')
        const orgs = acc.account?.organizations ?? []
        if (!orgs.length) throw new Error('API key ini nggak punya organization di Buffer')
        const org = orgs[0]

        // 2. upload bytes (video ATAU foto — endpoint Buffer sama)
        const mime = foto
            ? (target.message?.imageMessage?.mimetype || mimeDoc || 'image/jpeg')
            : (target.message?.videoMessage?.mimetype || mimeDoc || 'video/mp4')
        const ekstensi = ({ 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4' })[mime]
            || (foto ? '.jpg' : '.mp4')
        const asset = await uploadVideo(key, buf, `uptiktok-${Date.now()}${ekstensi}`, org.id)

        // 3. channel TikTok
        const { channel, channels } = await cariChannelTiktok(key, org.id)
        if (!channel) {
            const daftar = channels.map((c) => c.service || c.displayName || '?').join(', ') || 'tidak ada channel'
            throw new Error(`Channel TikTok nggak ketemu di Buffer. Channel tersedia: ${daftar}`)
        }

        // 4. createPost (antrean)
        const post = await buatPost(key, { text: caption, channelId: channel.id, assetId: asset.id, foto })

        await msg.react('✅').catch(() => {})
        return msg.reply(
            `${foto ? '🖼️' : '🎬'} *${jenisLabel} Masuk Antrean TikTok (Buffer)*\n\n` +
            `• Post ID: ${post.id}\n` +
            `• Channel: ${channel.displayName || channel.name}\n` +
            `• Caption: ${caption || '(kosong)'}\n\n` +
            `Mode \`addToQueue\` — cek statusnya di publish.buffer.com.`
        )
    } catch (err) {
        if (debugAktif()) logError('uptiktok', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'uptiktok', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['uptiktok'],
        Alias: ['uploadtiktok', 'buffertt'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕦𝕡𝕥𝕚𝕜𝕥𝕠𝕜',
            '',
            '❓ Mengupload Video / Foto Ke TikTok Lewat Buffer API (Masuk Antrean).',
            '❓ Reply Video Atau Foto · API Key Bisa Ditempel Atau Disimpan Sekali Dengan `set`.',
            '❓ Sisanya Jadi Caption Post.',
            '📌 Contoh: <prefix>uptiktok 1a2b3c4d... caption video',
            '📌 Contoh: <prefix>uptiktok set 1a2b3c4d...'
        ],
        proses: ['⏳ Sedang Mengupload Ke Buffer, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
