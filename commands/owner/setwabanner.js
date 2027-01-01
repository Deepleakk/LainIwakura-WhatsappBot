import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { compressGroupPicture } from '../../lib/handler/grouppp.js'
import { S_WA, pastikanClient } from '../../lib/handler/waweb.js'

const BATAS_KB = 400
const TIMEOUT_MS = 120000

function pickImage(target) {
    const m = target?.message || target?.rawMessage || {}
    const raw = m.imageMessage || m.documentWithCaptionMessage?.message?.documentMessage
    if (!raw) return null
    const mime = raw.mimetype || raw.mimeType || ''
    const ext = String(raw.fileName || '').split('.').pop()?.toLowerCase()
    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) return target
    return null
}

function buildBannerIq(jpeg) {
    return {
        tag: 'iq',
        attrs: { to: S_WA, type: 'set', xmlns: 'w:profile:banner' },
        content: [{ tag: 'banner', attrs: {}, content: [{ tag: 'image', attrs: { type: 'image' }, content: jpeg }] }]
    }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        pastikanClient(msg.client)
        const arg = String(msg.args?.[0] ?? '').toLowerCase()

        if (['hapus', 'delete', 'del', 'off'].includes(arg)) {
            const resp = await msg.client.lowlevel.query({
                tag: 'iq',
                attrs: { to: S_WA, type: 'set', xmlns: 'w:profile:banner' }
            }, TIMEOUT_MS)
            const ok = String(resp?.attrs?.type ?? 'result').toLowerCase() !== 'error'
            await msg.react(ok ? '✅' : '❌').catch(() => {})
            return msg.reply(ok ? '✅ Banner dihapus (kalau kliennya support 🙏).' : `❌ Server nolak: ${JSON.stringify(resp?.attrs ?? {})}`)
        }

        const target = pickImage(msg.quoted) || pickImage(msg)
        if (!target) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(
                `🎨 *BANNER / COVER PROFIL WA*\n\n` +
                `Reply/kirim gambar + \`${msg.prefix}setwabanner\`\n` +
                `\`${msg.prefix}setwabanner hapus\` — hapus banner\n\n` +
                `⚠️ *Fitur ini EXPERIMENTAL.* Banner WA belum didokumentasi resmi; ` +
                `di banyak klien (WA stable) ga muncul, dan IQ-nya bisa ditolak/diabaikan server. ` +
                `Kalau gagal/timeout itu normal — bukan salah konfigurasi bot.`
            )
        }

        const buffer = await target.download()
        if (!buffer?.length) throw new Error('gambar kosong')
        const kecil = await compressGroupPicture(buffer, BATAS_KB)
        await msg.reply(`⏳ Kirim banner… *${kecil.px}px · ${kecil.kb.toFixed(1)} KB*`).catch(() => {})

        const resp = await msg.client.lowlevel.query(buildBannerIq(kecil.jpeg), TIMEOUT_MS)
        const tipe = String(resp?.attrs?.type ?? 'result').toLowerCase()
        if (tipe === 'error') {
            await msg.react('❌').catch(() => {})
            return msg.reply(
                `❌ Server WA *nolak* banner (code ${resp?.attrs?.code ?? '?'}).\n` +
                `_Fitur banner memang belum didukung banyak klien/akun._`
            )
        }
        await msg.react('✅').catch(() => {})
        return msg.reply(
            `✅ Banner terkirim ke server (${kecil.px}px · ${kecil.kb.toFixed(1)} KB).\n` +
            `_Cek di WhatsApp → Profil. Kalau ga muncul, berarti klien/akun ini belum support banner._`
        )
    } catch (err) {
        if (debugAktif()) logError('setwabanner', err)
        await msg.react('❌').catch(() => {})
        const timeout = /timeout/i.test(String(err?.message ?? ''))
        return msg.reply(
            timeout
                ? `⚠️ *Timeout* — server WA ga bales IQ banner (fakta: fitur ini belum didukung luas). ` +
                  `Bot aman, ga ada yang rusak. Coba lagi nanti atau skip fitur ini.`
                : balasError(msg, 'setwabanner', err)
        ).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 2,
        Name: ['setwabanner'],
        Alias: ['wabanner', 'setbanner', 'setcoverwa'],
        Category: ['owner'],
        Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setwabanner',
            '',
            '❓ Mengatur Banner WhatsApp',
            '📌 Contoh: <prefix>setwabanner <url|reply>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
