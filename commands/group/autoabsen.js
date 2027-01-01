import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup, updateGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'
import { JAM_TUTUP_DEFAULT, jamSekarang } from '../../lib/handler/absen.js'

async function run(msg, helper) {
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const g = getGroup(msg.from)
        const st = { ...(g?.GroupSettings ?? {}) }
        const arg = (msg.args ?? []).map((a) => String(a))

        const ambil = (kunci) => {
            const t = arg.find((a) => a.toLowerCase().startsWith(`-${kunci}:`))
            return t ? t.slice(t.indexOf(':') + 1) : ''
        }
        const mulai = ambil('start')
        const nama = ambil('name') || 'Absen'

        if (arg[0] === 'off') {
            st.autoAbsen = { aktif: false, nama: st.autoAbsen?.nama ?? nama, mulai: st.autoAbsen?.mulai ?? '', tutup: JAM_TUTUP_DEFAULT }
            updateGroup(msg.from, { GroupSettings: st })
            await msg.react('✅').catch(() => {})
            return msg.reply('autoabsen dimatiin')
        }

        if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(mulai)) {
            await msg.react('❓').catch(() => {})
            return msg.reply(
                `pakai: \`${msg.prefix}autoabsen -start:06:00 -name:Pagi\`\n` +
                `sekarang: ${st.autoAbsen?.aktif ? `on · ${st.autoAbsen.nama} · mulai ${st.autoAbsen.mulai}` : 'off'} (WIB ${jamSekarang()})`
            )
        }

        st.autoAbsen = { aktif: true, nama: String(nama).slice(0, 40), mulai, tutup: JAM_TUTUP_DEFAULT }
        updateGroup(msg.from, { GroupSettings: st })
        await msg.react('🗓️').catch(() => {})
        return msg.reply(
            `🗓️ absen *${st.autoAbsen.nama}* siap · mulai ${mulai} · tutup ${JAM_TUTUP_DEFAULT}\n` +
            `buka sesinya: \`${msg.prefix}mulaiabsen ${st.autoAbsen.nama}\``
        )
    } catch (err) {
        if (debugAktif()) logError('autoabsen', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'autoabsen', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['autoabsen'],
        Alias: ['absenauto'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 autoabsen',
            '',
            '\u2753 Gunakan ;;autoabsen on|off Untuk Mengatur Absen Otomatis'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
