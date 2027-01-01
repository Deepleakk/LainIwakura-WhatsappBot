import { logError } from '../../lib/handler/log.js'
import { getGroup } from '../../lib/handler/groupfetch.js'
import { compressGroupPicture, sendGroupPictureIq, BATAS_KB, IQ_TIMEOUT_MS } from '../../lib/handler/grouppp.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const target = (msg.quoted && /image/i.test(String(msg.quoted.type ?? ''))) ? msg.quoted
            : (/image/i.test(String(msg.type ?? '')) ? msg : null)
        if (!target) {
            await msg.react('❌').catch(() => {})
            return msg.reply(
                `kirim/reply gambar buat jadi PP grup\n` +
                `pakai: \`${msg.prefix}setppgc\` · tambah \`kecil\` (file mini) atau \`hd\` (kualitas max)`
            )
        }

        const arg = String(msg.args?.[0] ?? '').toLowerCase()
        const hd = ['hd', 'max', 'tinggi', 'besar'].includes(arg)
        const mini = ['kecil', 'mini', 'low', 'hemat'].includes(arg)
        const batasKb = hd ? 250 : mini ? 20 : BATAS_KB
        const timeoutMs = hd ? 300000 : mini ? 120000 : IQ_TIMEOUT_MS

        let buffer
        try {
            buffer = await target.download()
        } catch (err) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`❌ Download gambar gagal: ${err.message}`)
        }
        if (!buffer?.length) throw new Error('gambar kosong')

        const kecil = await compressGroupPicture(buffer, batasKb)
        const kb = kecil.kb.toFixed(1)
        await msg.reply(
            `⏳ Upload PP grup… *${kecil.px}px · ${kb} KB*\n` +
            `_Jangan kirim apa-apa dulu; di internet lambat ini bisa 1–3 menit._`
        ).catch(() => {})

        const hasil = await sendGroupPictureIq(msg.client, msg.from, kecil.jpeg, { timeoutMs })
        logError('[setppgc]', JSON.stringify({ jid: msg.from, px: kecil.px, kb, attempts: hasil.attempts }))

        await msg.react('✅').catch(() => {})
        const g = getGroup(msg.from)
        return msg.reply(
            `✅ PP grup *${g?.Subject || msg.from}* berhasil diganti.\n` +
            `_${kecil.px}px · ${kb} KB${hasil.attempts > 1 ? ` · ${hasil.attempts}x coba` : ''}_`
        )
    } catch (err) {
        logError('setppgc', err)
        await msg.react('❌').catch(() => {})
        const timeout = /timeout/i.test(String(err?.message ?? ''))
        const pesan = timeout
            ? `❌ Upload PP *timeout* — koneksi bot kelihatan lambat (upload IQ ga selesai).\n` +
              `Coba: \`${msg.prefix}setppgc kecil\` (file ~20 KB) atau ulang pas sinyal lebih bagus.`
            : `❌ Gagal ganti PP grup: ${err.message}`
        return msg.reply(pesan).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setppgc'],
        Alias: ['setgrouppp', 'grouppp', 'setppgroup'],
        Category: ['group'],
        Owner: false, Admin: true, Premium: false,
        Active: true, onlyGroup: true, onlyPrivate: false,
        BotAdmin: true,
    }

    const helper = {
        help: [
            '\u2318 setppgc',
            '',
            '\u2753 Gunakan ;;setppgc Untuk Mengganti Foto Profil Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
