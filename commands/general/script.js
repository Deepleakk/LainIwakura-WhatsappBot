import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const REPO_DEFAULT = 'Deepleakk/LainIwakura-WhatsappBot'

function linkRepo() {
    let repo = REPO_DEFAULT
    try {
        const r = String(getConfig()?.update?.repo || '').trim()
        if (r) repo = r.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '')
    } catch { /* config gagal dibaca → pakai repo default */ }
    if (/^https?:\/\//i.test(repo)) return repo
    return `https://github.com/${repo.replace(/^\/+/, '')}`
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const link = linkRepo()
        const namaRepo = link.split('/').filter(Boolean).pop() || 'GitHub'
        // teks persis permintaan owner (typo "Melakui"/"Github" sengaja dipertahankan)
        const text = `Script Bot Ini Bisa Anda Dapatkan Di Github Melakui Link Dibawah:\n${link}`
        await msg.client.message.send(msg.from, {
            type: 'text',
            text,
            linkPreview: {
                matchedText: link,
                previewType: 1,
                title: namaRepo,
                description: 'Script Bot WhatsApp — GitHub Repository'
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('script', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'script', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['script'],
        Alias: ['sc'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Mengambil Link Script, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Link Script Berhasil Dikirim.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
