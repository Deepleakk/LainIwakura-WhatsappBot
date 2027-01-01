import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup, updateGroup, scheduleGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'

export function normalJam(t) {
    const m = /^(\d{1,2})[.:](\d{2})$/.exec(String(t ?? '').trim())
    if (!m) return null
    const h = Number(m[1]), menit = Number(m[2])
    if (h > 23 || menit > 59) return null
    return `${String(h).padStart(2, '0')}:${String(menit).padStart(2, '0')}`
}

async function run(msg, helper) {
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const g = getGroup(msg.from)
        const st = { ...(g?.GroupSettings ?? {}) }
        const arg = (msg.args ?? []).map((a) => String(a).toLowerCase())

        const mode = arg.find((a) => a === 'on' || a === 'off') ?? ''
        const setArg = arg.find((a) => a.startsWith('-set:'))
        const jam = setArg ? normalJam(setArg.slice(5)) : null

        if (setArg && !jam) {
            await msg.react('❌').catch(() => {})
            return msg.reply('format jam salah · contoh `-set:22.00`')
        }

        if (mode === 'off') {
            st.autoCloseOn = false
            st.AutoOpenClose = !!(st.autoOpenOn || st.autoCloseOn)
            updateGroup(msg.from, { GroupSettings: st })
            scheduleGroup(msg.client, msg.from)
            await msg.react('✅').catch(() => {})
            return msg.reply('auto tutup dimatiin')
        }

        if (mode === 'on') {
            if (jam) st.Close = jam
            if (!st.Close) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`set jamnya dulu · \`${msg.prefix}autoclose on -set:22.00\``)
            }
            st.autoCloseOn = true
            st.AutoOpenClose = true
            updateGroup(msg.from, { GroupSettings: st })
            scheduleGroup(msg.client, msg.from)
            await msg.react('⏰').catch(() => {})
            return msg.reply(`⏰ grup ditutup otomatis jam ${st.Close} (WIB)`)
        }

        await msg.react('ℹ️').catch(() => {})
        return msg.reply(
            `auto tutup: *${st.autoCloseOn === false || !st.Close ? 'off' : 'on'}* · jam ${st.Close || '-'}\n` +
            `pakai: \`${msg.prefix}autoclose on -set:22.00\``
        )
    } catch (err) {
        if (debugAktif()) logError('autoclose', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'autoclose', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['autoclose'],
        Alias: ['autotutup'],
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
            '\u2318 autoclose',
            '',
            '\u2753 Gunakan ;;autoclose on|off Untuk Mengatur Jam Tutup Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
