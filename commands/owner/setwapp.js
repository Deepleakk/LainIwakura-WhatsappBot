import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { compressGroupPicture, BATAS_KB, IQ_TIMEOUT_MS } from '../../lib/handler/grouppp.js'
import { setProfilePicture, delProfilePicture } from '../../lib/handler/waweb.js'

function pickImage(target) {
    const m = target?.message || target?.rawMessage || {}
    const raw = m.imageMessage || m.documentWithCaptionMessage?.message?.documentMessage || m.documentMessage
    if (!raw) return null
    const mime = raw.mimetype || raw.mimeType || ''
    const ext = String(raw.fileName || '').split('.').pop()?.toLowerCase()
    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) return target
    return null
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const arg = String((msg.args?.[0] ?? msg.text ?? '')).trim().split(/\s+/)[0].toLowerCase()

        if (['hapus', 'delete', 'del', 'off'].includes(arg)) {
            await delProfilePicture(msg.client)
            await msg.react('✅').catch(() => {})
            return msg.reply('✅ PP akun bot dihapus.')
        }

        const target = pickImage(msg.quoted) || pickImage(msg)
        if (!target) {
            await msg.react('❌').catch(() => {})
            return msg.reply(
                `❌ Kirim/reply *gambar* buat dijadikan PP akun bot.\n\n` +
                `\`${msg.prefix}setwapp\` — auto (≤45 KB)\n` +
                `\`${msg.prefix}setwapp kecil\` — ≤20 KB (internet lambat)\n` +
                `\`${msg.prefix}setwapp hd\` — ≤250 KB (internet cepat)\n` +
                `\`${msg.prefix}setwapp hapus\``
            )
        }

        const hd = ['hd', 'max', 'besar'].includes(arg)
        const mini = ['kecil', 'mini', 'low'].includes(arg)
        const batasKb = hd ? 250 : mini ? 20 : BATAS_KB
        const timeoutMs = hd ? 300000 : mini ? 120000 : IQ_TIMEOUT_MS

        const buffer = await target.download()
        if (!buffer?.length) throw new Error('gambar kosong')
        const kecil = await compressGroupPicture(buffer, batasKb)

        await msg.reply(`⏳ Upload PP akun… *${kecil.px}px · ${kecil.kb.toFixed(1)} KB*`).catch(() => {})
        const { ok } = await setProfilePicture(msg.client, kecil.jpeg, { timeoutMs })
        if (!ok) throw new Error('server WA nolak IQ PP (iq type=error)')

        await msg.react('✅').catch(() => {})
        return msg.reply(`✅ *PP akun bot diganti* — ${kecil.px}px · ${kecil.kb.toFixed(1)} KB`)
    } catch (err) {
        if (debugAktif()) logError('setwapp', err)
        await msg.react('❌').catch(() => {})
        const timeout = /timeout/i.test(String(err?.message ?? ''))
        return msg.reply(
            timeout
                ? `❌ Upload PP timeout — koneksi bot lambat. Coba \`${msg.prefix}setwapp kecil\` atau ulang pas sinyal bagus.`
                : balasError(msg, 'setwapp', err)
        ).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['setwapp'],
        Alias: ['setpbbot', 'wapp', 'swpp', 'setpwa'],
        Category: ['owner'],
        Owner: true, Admin: false, Premium: false,
        Active: true, onlyGroup: false, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setwapp',
            '',
            '❓ Mengatur Foto Profil WhatsApp',
            '📌 Contoh: <prefix>setwapp'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
