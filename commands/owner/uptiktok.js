import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

/**
 * uptiktok — upload video ke TikTok lewat Buffer API (buffer.com).
 *
 * Permintaan owner (2 Jan 2027): `.uptiktok <api keys buffer>` — "gabut aja".
 * Alur (docs resmi developers.buffer.com):
 *   1. GraphQL `account { organizations { id } }`  → org ID (buat metadata upload)
 *   2. POST bytes (video/FOTO) ke `uploads.buffer.com` → asset ID (tus, 1 request ≤100MB)
 *   3. GraphQL `channels(input: { organizationId })` → cari channel `service: tiktok`
 *   4. GraphQL `createPost` (schedulingType automatic, mode shareNow) → langsung diposting
 *
 * Owner 2 Jan: "uptiktok jgn schedule tapi langsung" → `mode: shareNow`
 * (publish langsung, bukan `addToQueue`/antrean).
 *
 * API key DITEMPEL LANGSUNG tiap jalan (`<prefix>uptiktok <key> [caption]`) —
 * owner 2 Jan: "jgn pake set ... langsung aja, set mah ribet" → jalur `set`
 * + simpan config DIBUANG.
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

/** Bikin post LANGSUNG publish (`shareNow`) — aset video ATAU foto. */
async function buatPost(key, { text, channelId, assetId, foto = false }) {
    const media = foto
        ? `{ image: { id: ${JSON.stringify(assetId)} } }`
        : `{ video: { id: ${JSON.stringify(assetId)} } }`
    const q = `mutation { createPost(input: { text: ${JSON.stringify(text)}, channelId: ${JSON.stringify(channelId)}, schedulingType: automatic, mode: shareNow, assets: [${media}] }) { ... on PostActionSuccess { post { id text } } ... on MutationError { message } } }`
    const data = await gql(key, q)
    const hasil = data.createPost
    if (!hasil) throw new Error('createPost balikin kosong')
    if (hasil.post?.id) return hasil.post
    throw new Error(hasil.message || 'createPost gagal')
}

async function run(msg, helper) {
    try {
        const arg0 = String(msg.args?.[0] ?? '')

        // key = ARGUMEN PERTAMA, tempel langsung tiap jalan (owner: "jgn pake set,
        // langsung aja — set mah ribet"). Jalur `set` + simpan config DIBUANG.
        let key = ''
        let sisa = msg.args.slice(0)
        if (/^[A-Za-z0-9._-]{16,}$/.test(arg0)) {
            key = arg0
            sisa = msg.args.slice(1)
        }
        if (!key) {
            return msg.reply(
                `❓ API Key Buffer Belum Ada — Tempel Langsung Tiap Kali Jalan.\n` +
                `📌 Contoh: ${msg.prefix}uptiktok 1a2b3c4d... caption post`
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

        // 4. createPost (langsung publish — bukan antrean)
        const post = await buatPost(key, { text: caption, channelId: channel.id, assetId: asset.id, foto })

        await msg.react('✅').catch(() => {})
        return msg.reply(
            `${foto ? '🖼️' : '🎬'} *${jenisLabel} Langsung Diposting Ke TikTok (Buffer)*\n\n` +
            `• Post ID: ${post.id}\n` +
            `• Channel: ${channel.displayName || channel.name}\n` +
            `• Caption: ${caption || '(kosong)'}\n\n` +
            `Mode \`shareNow\` — Buffer langsung publish sekarang, cek hasilnya di TikTok / publish.buffer.com.`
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
            '❓ Mengupload Video / Foto Ke TikTok Lewat Buffer API (Langsung Post, Bukan Antrean).',
            '❓ Reply Video Atau Foto · API Key Ditempel Langsung Tiap Kali (Tanpa `set`).',
            '❓ Sisanya Jadi Caption Post.',
            '📌 Contoh: <prefix>uptiktok 1a2b3c4d... caption post'
        ],
        proses: ['⏳ Sedang Mengupload Ke Buffer, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
