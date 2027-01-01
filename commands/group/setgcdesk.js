
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const text = (msg.args ?? []).join(' ').trim()
        const apply = async () => {
            const prev = await msg.client.group.queryGroupMetadata(msg.from)
                .then(g => g?.descId)
                .catch(() => undefined)
            await msg.client.group.setDescription(msg.from, text || null, prev)
        }
        try {
            await apply()
        } catch (err) {
            if (!/409|conflict/i.test(String(err?.message ?? ''))) throw err
            await new Promise(r => setTimeout(r, 1500))
            await apply()
        }
        await msg.reply(text ? `✅ Deskripsi grup → ${text}` : '✅ Deskripsi grup dihapus.')
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('setgcdesk', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setgcdesk', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setgcdesk'],
        Alias: [],
        Category: ['group'],
        Owner: false,
        Admin: true,
        BotAdmin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 setgcdesk',
            '',
            '\u2753 Gunakan ;;setgcdesk <teks> Untuk Mengatur Deskripsi Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
