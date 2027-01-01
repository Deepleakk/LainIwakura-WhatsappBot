/**
 * chatz-theme.js — mesin kirim "Chat Theme" grup (protocolMessage type 34 /
 * `chatThemeSetting`), dipakai `commands/group/setgctheme.js`.
 *
 * Konsepnya dari contoh Baileys owner (`tmp/chatz-theme-contoh.js`).
 *
 * KENAPA LEWAT `client.message.send` BIASA:
 *   Jalur `publishGroupSenderKeyMessage` yang dipanggil manual ternyata SELALU
 *   ditolak server: `error=421` (STALE_GROUP_ADDRESSING_MODE) — 4 percobaan
 *   (normal, refresh peserta, paksa pn, paksa lid) semuanya 421. Penyebabnya:
 *   jalur itu melewati penyiapan addressing/phash yang dipakai semua pesan
 *   lain yang normal. Jadi sekarang tema dikirim lewat jalur NORMAL, dan
 *   `type`/`mediatype`-nya dibetulkan oleh patch zapo
 *   (PATCH-ZAPO-CHATZ-THEME-TYPE / -MEDIA di lib/handler/patch-zapo.js):
 *
 *       protocolMessage type 34 → stanza type="media" + enc mediatype="chat_theme"
 *
 *   Tanpa patch itu, `resolveMessageTypeAttrFrom()` menganggap SEMUA
 *   protocolMessage sebagai "text" (tanpa mediatype), dan tema nggak kebaca HP.
 *
 * PENTING soal isi payload (ikut contoh, jangan ditambah):
 *   `chatThemeSetting.wallpaper` itu DISKRIMINATOR oneof, bukan field wire —
 *   nggak perlu diisi. `protocolMessage.key` / `timestampMs` juga nggak dipakai
 *   di contoh, jadi nggak dikirim.
 *
 * Wallpaper custom: HKDF "WhatsApp Chat Wallpaper Keys" (112 byte) →
 * AES-256-CBC + HMAC-SHA256 10 byte, upload ke `/mms/chat-wallpaper-image/`.
 * Ini di luar `WA_MEDIA_HKDF_INFO` zapo, jadi memang manual.
 */
import { createCipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto'
import { proto, isGroupJid } from 'zapo-js'
import { botAdminDi } from '../handler/botadmin.js'

export const TIPE_CHAT_THEME = proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING
export const HKDF_WALLPAPER = 'WhatsApp Chat Wallpaper Keys'
export const JALUR_UPLOAD_WALLPAPER = '/mms/chat-wallpaper-image'

/** Animated wallpaper yang dikenal WhatsApp (lihat list ID tema). */
export const ANIMASI_WALLPAPER = ['gradient', 'iridescent', 'aurora', 'lavaLamp']

/** Wallpaper stock paling kepake — ID lain tetap diterima apa adanya. */
export const STOCK_PILIHAN = [
    'wallpaper_joshua_tree_moon_001',
    'wallpaper_beach_palm_trees_001',
    'wallpaper_sunset_001',
    'wallpaper_night_001',
    'wallpaper_morning_001',
    'wallpaper_space_001',
    'wallpaper_fresh_rose_001',
    'wallpaper_lilac_001',
    'wallpaper_neon_dusk_001',
    'wallpaper_laser_001'
]

const angka01 = (v) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
}

/**
 * `#RRGGBB` / `RRGGBB` / `#AARRGGBB` → ARGB 0xAARRGGBB (unsigned).
 */
export function argbDariHex(hex, alfa = 0xff) {
    const bersih = String(hex ?? '').replace(/[^0-9a-fA-F]/g, '')
    if (bersih.length !== 6 && bersih.length !== 8) {
        throw new Error(`warna harus #RRGGBB (dapat: ${hex})`)
    }
    return (bersih.length === 8 ? parseInt(bersih, 16) : ((alfa << 24) | parseInt(bersih, 16))) >>> 0
}

/**
 * Susun `proto.Message` chat theme.
 * Salah satu dari: `hapus`, `stockImageId`, `animatedId`, `solidColor`, `customImage`.
 */
export function bangunChatTheme(setting = {}) {
    const isi = { settingTimestampMs: Date.now(), clearTheme: setting.hapus === true }

    if (!isi.clearTheme) {
        if (setting.stockImageId) {
            isi.stockImage = {
                stockImageId: String(setting.stockImageId),
                dimLevel: angka01(setting.dimLevel)
            }
        } else if (setting.animatedId) {
            isi.animatedWallpaper = {
                animatedWallpaperId: String(setting.animatedId),
                dimLevel: angka01(setting.dimLevel)
            }
        } else if (setting.solidColor) {
            const terang = argbDariHex(setting.solidColor)
            const gelap = setting.solidColorGelap ? argbDariHex(setting.solidColorGelap) : terang
            isi.solidColor = {
                backgroundLightArgb: terang,
                backgroundDarkArgb: gelap,
                isDoodleEnabled: setting.doodle !== false,
                doodleLightArgb: argbDariHex(setting.warnaDoodle ?? '#ffffff'),
                doodleDarkArgb: argbDariHex(setting.warnaDoodle ?? '#222222')
            }
        } else if (setting.customImage) {
            isi.customImage = { ...setting.customImage, dimLevel: angka01(setting.dimLevel) }
        } else {
            throw new Error('setelan tema kosong (butuh stockImageId/animatedId/solidColor/customImage/hapus)')
        }
        if (setting.colorSchemeId) isi.colorSchemeId = String(setting.colorSchemeId)
    }

    return { protocolMessage: { type: TIPE_CHAT_THEME, chatThemeSetting: isi } }
}

/**
 * Enkripsi wallpaper custom persis skema contoh (HKDF 112 byte → AES-256-CBC →
 * HMAC-SHA256 10 byte). Dipisah dari upload biar bisa dites offline.
 */
export function enkripsiWallpaperCustom(gambar, mediaKey = randomBytes(32)) {
    const isi = Buffer.from(gambar)
    if (!isi.length) throw new Error('gambar kosong')
    const expanded = Buffer.from(hkdfSync('sha256', mediaKey, Buffer.alloc(32), HKDF_WALLPAPER, 112))
    const iv = expanded.subarray(0, 16)
    const cipherKey = expanded.subarray(16, 48)
    const macKey = expanded.subarray(48, 80)

    const cipher = createCipheriv('aes-256-cbc', cipherKey, iv)
    const enc = Buffer.concat([cipher.update(isi), cipher.final()])
    const mac = createHmac('sha256', macKey).update(Buffer.concat([iv, enc])).digest().subarray(0, 10)

    const body = Buffer.concat([enc, mac])
    return {
        mediaKey,
        body,
        fileSha256: createHash('sha256').update(isi).digest(),
        fileEncSha256: createHash('sha256').update(body).digest()
    }
}

/** URL upload wallpaper: token = base64url(fileEncSha256), sama kayak contoh. */
export function urlUploadWallpaper(host, auth, fileEncSha256) {
    const token = Buffer.from(fileEncSha256).toString('base64url')
    return `https://${host}${JALUR_UPLOAD_WALLPAPER}/${encodeURIComponent(token)}` +
        `?auth=${encodeURIComponent(auth)}&token=${encodeURIComponent(token)}`
}

/** Cari node bertag tertentu di respons IQ (bentuknya bisa node / {node} / array). */
function cariNode(nilai, tag, kedalaman = 0) {
    if (!nilai || kedalaman > 6) return null
    if (Array.isArray(nilai)) {
        for (const isi of nilai) {
            const hasil = cariNode(isi, tag, kedalaman + 1)
            if (hasil) return hasil
        }
        return null
    }
    if (typeof nilai !== 'object') return null
    if (nilai.tag === tag) return nilai
    for (const kunci of ['node', 'content', 'attrs']) {
        const hasil = cariNode(nilai[kunci], tag, kedalaman + 1)
        if (hasil) return hasil
    }
    return null
}

/**
 * Ambil `media_conn` (auth + host) dari server. zapo nggak ngekspor
 * `parseMediaConnResponse`, jadi IQ-nya dikirim lewat `client.lowlevel.query`
 * dan hasilnya dibaca di sini — bentuknya sama dengan buildMediaConnIq() zapo.
 */
export async function ambilMediaConn(client) {
    const respons = await client.lowlevel.query({
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', xmlns: 'w:m', type: 'set' },
        content: [{ tag: 'media_conn', attrs: {} }]
    }, 30000)

    const mc = cariNode(respons, 'media_conn')
    if (!mc) throw new Error('respons media_conn nggak ketemu')
    const auth = mc.attrs?.auth
    if (!auth) throw new Error('media_conn tanpa auth')

    const host = (mc.content ?? []).filter((c) => c?.tag === 'host' && c?.attrs?.hostname)
    const utama = host.find((h) => h.attrs.type !== 'fallback') ?? host[0]
    if (!utama) throw new Error('media_conn tanpa host')
    return { auth, host: utama.attrs.hostname }
}

/** Upload gambar wallpaper custom → objek `customImage` siap dipakai. */
export async function uploadWallpaperCustom(client, gambar, { dimLevel = 0.3 } = {}) {
    const { auth, host } = await ambilMediaConn(client)
    const berkas = enkripsiWallpaperCustom(gambar)
    const res = await fetch(urlUploadWallpaper(host, auth, berkas.fileEncSha256), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/octet-stream',
            Origin: 'https://web.whatsapp.com'
        },
        body: berkas.body
    })
    const teks = await res.text()
    let json = {}
    try { json = JSON.parse(teks) } catch { /* bukan json — ditangani di bawah */ }
    const directPath = json.direct_path || json.directPath
    if (!directPath) throw new Error(`upload wallpaper gagal (HTTP ${res.status}): ${teks.slice(0, 160)}`)
    return {
        directPath,
        mediaKey: berkas.mediaKey,
        fileSha256: berkas.fileSha256,
        fileEncSha256: berkas.fileEncSha256,
        dimLevel: angka01(dimLevel)
    }
}

/**
 * Bot ini admin grup atau bukan.
 *   true  → admin
 *   false → PASTI bukan admin
 *   null  → nggak bisa dipastikan (metadata gagal diambil)
 *
 * PENTING: WhatsApp nolak chat theme dari non-admin dengan nack 421 — dan 421
 * itu kelihatan sama kayak "stale group addressing mode", jadi dulu sempat
 * dikejar ke addressing mode padahal akar masalahnya cuma bot belum admin.
 */
export async function cekAdminBot(client, jid) {
    // SATU sumber: lib/handler/botadmin.js (dipakai juga buat gate command)
    return botAdminDi(client, jid)
}

/**
 * Kirim setelan tema ke satu grup lewat jalur kirim normal.
 * `type`/`mediatype` stanza dibetulkan patch zapo (lihat kepala file ini),
 * jadi addressing, phash, dan retry-nya sama persis dengan pesan biasa.
 */
export async function kirimChatTheme(client, jid, setting = {}) {
    if (!isGroupJid(jid)) throw new Error('chat theme cuma lewat jalur grup (skmsg)')
    if (!client?.message?.send) throw new Error('client.message.send nggak ada')

    // cek prasyarat dulu — daripada nunggu nack 421 yang bikin bingung
    const admin = await cekAdminBot(client, jid)
    if (admin === false) {
        throw new Error('Bot belum jadi ADMIN grup ini. WhatsApp nolak chat theme dari non-admin (nack 421) — jadikan bot admin dulu, baru ulangi.')
    }

    const message = bangunChatTheme(setting)
    try {
        const hasil = await client.message.send(jid, message)
        return {
            id: hasil?.key?.id ?? hasil?.id ?? null,
            hasil
        }
    } catch (err) {
        // 421 yang lolos dari precheck (metadata basi) → kasih tau penyebab aslinya
        if (String(err?.message ?? '').includes('error=421')) {
            const jelas = new Error('server nolak chat theme (nack 421) — penyebab paling umum: bot bukan admin grup. ' + err.message)
            jelas.cause = err
            throw jelas
        }
        throw err
    }
}