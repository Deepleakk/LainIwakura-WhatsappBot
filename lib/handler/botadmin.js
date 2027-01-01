/**
 * botadmin.js — "bot ini ADMIN grup atau bukan" + pesan bakunya.
 *
 * Dipakai:
 *   • `dispatch.js` → gate command yang meta-nya `BotAdmin: true`
 *     (kick, promote, demote, mute, unmute, close, open, setgcname, setgcdesk,
 *      setppgc, setgcnotif, delete, setgcephemeral, setgctheme, …)
 *   • `lib/function/chatz-theme.js` → prasyarat kirim chat theme
 *
 * Pesan ke user WAJIB persis ini (permintaan owner 2026-12-13):
 *   "🤖 Bot Belum Menjadi Admin!\nPromote Bot Terlebih Dahulu Untuk Menggunakan Command Ini"
 */
import { cleanId } from './lid-cache.js'
import { logError } from './log.js'

export const PESAN_BOT_BUKAN_ADMIN =
    '🤖 Bot Belum Menjadi Admin!\n' +
    'Promote Bot Terlebih Dahulu Untuk Menggunakan Command Ini'

/**
 * Apakah bot sendiri admin grup ini?
 * @returns {Promise<true|false|null>} null = nggak bisa dipastikan (metadata gagal)
 */
export async function botAdminDi(client, jid) {
    if (!client?.group?.queryGroupMetadata || !jid) return null
    try {
        const cred = client.auth?.credentials ?? {}
        const bare = cleanId(cred.meJid ?? '')
        const lid = cleanId(cred.meLid ?? '')
        if (!bare && !lid) return null

        const meta = await client.group.queryGroupMetadata(jid)
        const peserta = meta?.participants ?? []
        const admin = peserta.some((p) => {
            if (!p?.isAdmin && !p?.isSuperAdmin) return false
            const cid = cleanId(p?.jid ?? p?.id ?? '')
            if (!cid) return false
            return (bare && cid === bare) || (lid && cid === lid)
        })
        return admin
    } catch (err) {
        logError('botadmin', err)
        return null
    }
}

/**
 * Gate siap pakai: balikin `true` kalau command HARUS dihentikan (sudah dibalas).
 * `null` (metadata gagal) → dibiarkan lewat, jangan ngeblok tanpa bukti.
 */
export async function tolakKalauBotBukanAdmin(msg) {
    const status = await botAdminDi(msg?.client, msg?.from)
    if (status !== false) return false
    try {
        await msg.reply(PESAN_BOT_BUKAN_ADMIN)
    } catch { /* gagal balas tetap dihentikan */ }
    return true
}

/**
 * Bot bukan admin tapi butuh hapus pesan (antilink/antitoxic/antiloud)?
 * Kabarin pelaku + SEMUA ADMIN grup, pakai format yang diminta owner:
 *
 *   ⚠️ Link Detected
 *   <tag pelaku> Telah Mengirim link tetapi bot bukan admin
 *   <tag semua admin> mohon tindak lanjuti
 *
 * @returns {Promise<boolean>} true = sudah dikabarin (pemanggil berhenti)
 */
export async function kabarBotBukanAdmin(msg, { judul = 'Link', kata = 'link' } = {}) {
    const { getGroupParticipants } = await import('./groupfetch.js')
    const { pesertaUntukTag, jidsAdmin } = await import('../function/mention.js')

    let peserta = []
    try { peserta = await getGroupParticipants(msg.client, msg.from) } catch { /* tanpa admin */ }
    const admin = jidsAdmin(peserta)

    const pelakuJid = msg.senderLid
        ? `${cleanId(msg.senderLid)}@lid`
        : (msg.senderBare ? `${cleanId(msg.senderBare)}@s.whatsapp.net` : '')
    const tagPelaku = pelakuJid ? `@${cleanId(pelakuJid)}` : 'seseorang'
    const tagAdmin = admin.map((a) => `@${cleanId(a.jid)}`).join(' ')

    const teks =
        `⚠️ ${judul} Detected\n` +
        `${tagPelaku} Telah Mengirim ${kata} tetapi bot bukan admin` +
        (tagAdmin ? `\n${tagAdmin} mohon tindak lanjuti` : '\nmohon ditindak lanjuti admin grup')

    try {
        await msg.client.message.send(msg.from, {
            conversation: teks
        }, {
            mentions: [...(pelakuJid ? [pelakuJid] : []), ...admin.map((a) => a.jid)]
        })
        return true
    } catch (err) {
        logError('kabar-bot-bukan-admin', err)
        return false
    }
}
