import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { CallState, EndCallReason } from '@zapo-js/voip'
import { stateGc, mainkan, pindahIndex, hapusAntrian, formatList, deps, participantsRing, bolehGabung, catatGabung, JEDA_GABUNG_MS } from '../../lib/handler/voip-gc.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const args = (msg.args ?? []).map(a => String(a).trim()).filter(Boolean)
        const sub = (args[0] || 'status').toLowerCase()
        const query = args.slice(1).join(' ').trim()
        const st = stateGc(msg.from)
        const voip = msg.client.voip

        if ((sub === 'start' || sub === 'stop') && !msg.isAdmin && !msg.isOwner) {
            await msg.react('❌').catch(() => {})
            return msg.reply('`start`/`stop` khusus admin grup')
        }

        switch (sub) {
            case 'start': {
                if (!voip) return msg.reply('plugin voip belum aktif')
                const calls = voip.getCalls?.() ?? []
                const existing = calls.find(c => c.groupJid === msg.from &&
                    ['active', 'connecting', 'incoming_ringing', 'ringing'].includes(c.stateData?.state))
                let callId = null
                let ringCount = 0
                if (!bolehGabung(msg.from)) {
                    await msg.reply(`⏳ Tunggu ${Math.round(JEDA_GABUNG_MS / 1000)} detik sebelum join call lagi di grup ini (biar akun bot aman).`)
                    return
                }
                if (existing) {
                    callId = existing.callId
                    const s = existing.stateData?.state
                    if (s === 'incoming_ringing' || s === 'ringing') { await voip.acceptCall(callId); catatGabung(msg.from) }
                    else if (existing.joinable && s !== 'active' && s !== 'connecting') { await voip.joinCall(callId); catatGabung(msg.from) }
                } else {
                    const joinables = voip.getJoinableCalls?.() ?? []
                    const joinableGc = joinables.find(c => c.groupJid === msg.from)
                    const ring = joinableGc?.callId || query || st.rings.filter(r => r !== st.callId).pop()
                    if (ring) {
                        try {
                            await voip.joinCall(ring)
                            catatGabung(msg.from)
                            callId = ring
                        } catch (e) { logError('gccallplay join ring', e) }
                    }
                    if (!callId) {
                        if (String(process.env.GCALLPLAY_ALLOW_START ?? '0') !== '1') {
                            await msg.react('⚠️').catch(() => {})
                            return msg.reply(
                                `⚠️ *Tidak ada Voice Call / Voice Chat aktif* di grup ini.\n\n` +
                                `WhatsApp Web (companion device) *tidak bisa memulai* Voice Chat / Group Call baru — ` +
                                `permintaan itu ditolak server (400/412) dan berisiko *403 failure_locked*.\n\n` +
                                `Cara pakai yang aman:\n` +
                                `1. Buka *Voice Chat* atau *Group Call* dari *HP (primary device)* terlebih dahulu.\n` +
                                `2. Lalu ketik \`${msg.prefix}gccallplay start\` agar bot ikut *join*.`
                            )
                        }
                        let participants = []
                        try { participants = await participantsRing(msg.client, msg.from) }
                        catch (e) { logError('gccallplay metadata grup', e) }
                        if (!participants.length) {
                            await msg.react('❌').catch(() => {})
                            return msg.reply('Tidak Ada member yang bisa di-ring · butuh LID, cek lid-cache / metadata grup\ntunggu ada group call masuk, nanti `start` ikut join')
                        }
                        ringCount = participants.length
                        callId = await voip.startCall({ groupJid: msg.from, participants })
                    }
                }
                st.callId = callId
                const c = voip.getCall?.(callId)
                st.active = c?.stateData?.state === CallState.Active
                st.rings = st.rings.filter(r => r !== callId)
                const sudahAda = st.queue[st.index]
                await msg.reply(`📞 Call ${st.active ? 'sudah aktif' : 'dimulai/join'}${ringCount ? ` — me-ring ${ringCount} member (LID)` : ''} — ${st.queue.length ? `antrian ${st.queue.length} lagu siap` : 'antrian masih kosong — `add`/`playnow` dulu'}.`)
                if (st.active && sudahAda && !st.playing) await mainkan(msg.client, st)
                break
            }

            case 'stop': {
                if (st.callId) {
                    try { await voip.endCall(st.callId, EndCallReason.UserEnded) } catch (e) { logError('gccallplay stop', e) }
                }
                const n = st.queue.length
                st.callId = null; st.active = false; st.playing = false; st.queue = []; st.index = 0
                await msg.reply(`📴 Call dihentikan. Antrian dibersihkan (${n} lagu).`)
                break
            }

            case 'add': {
                if (!query) return msg.reply(`contoh: ${msg.prefix}gccallplay add <judul/url>`)
                const item = await deps.cariLagu(query)
                if (!item) return msg.reply(`Tidak Ada hasil buat "${query}"`)
                st.queue.push(item)
                await msg.reply(`➕ Masuk antrian #${st.queue.length}: *${item.title}*${item.channel ? ` — ${item.channel}` : ''}`)
                if (st.active && !st.playing && st.queue[st.index] === item) await mainkan(msg.client, st)
                break
            }

            case 'playnow': {
                if (!query) return msg.reply(`contoh: ${msg.prefix}gccallplay playnow <judul/url>`)
                if (!voip || !st.callId || !st.active) return msg.reply('call belum aktif · `start` dulu (admin)')
                const item = await deps.cariLagu(query)
                if (!item) return msg.reply(`Tidak Ada hasil buat "${query}"`)
                await deps.downloadLagu(item, st.groupJid)
                await voip.loadAudio(st.callId, item.filePath)
                st.playing = true
                await msg.reply(`⏭️ Langsung play: *${item.title}*`)
                break
            }

            case 'next':
            case 'previous': {
                const r = await pindahIndex(msg.client, st, sub === 'next' ? 1 : -1)
                if (!r.item) return msg.reply('📭 Antrian kosong.')
                await msg.reply(`${sub === 'next' ? '⏭️' : '⏮️'} ${r.item.title}${r.ok ? '' : ' (call belum aktif — akan diputar saat aktif)'}`)
                break
            }

            case 'list': {
                await msg.reply(formatList(st))
                break
            }

            case 'remove': {
                const removed = hapusAntrian(st, parseInt(query, 10))
                if (!removed) return msg.reply(`❌ Nomor tidak valid. Antrian sekarang: 1..${st.queue.length || 0}`)
                await msg.reply(`🗑️ Dihapus #${parseInt(query, 10)}: *${removed.title}*`)
                break
            }

            case 'clear': {
                const n = st.queue.length
                st.queue = []; st.index = 0; st.playing = false
                await msg.reply(`🧹 Antrian dibersihkan (${n} lagu).`)
                break
            }

            case 'status':
            default: {
                const c = st.callId ? voip?.getCall?.(st.callId) : null
                const item = st.queue[st.index]
                await msg.reply([
                    '📊 *Status gccallplay*',
                    `Call: ${st.callId ? `\`${st.callId.slice(0, 12)}…\`` : 'tidak ada'} (state: ${c?.stateData?.state ?? (st.active ? 'active' : '-')})`,
                    `Aktif: ${st.active ? 'ya' : 'tidak'} — sedang diputar: ${st.playing ? 'ya' : 'tidak'}`,
                    `Lagu: ${item ? `*${item.title}*` : '-'}`,
                    `Antrian: ${st.queue.length ? `${Math.min(st.index + 1, st.queue.length)}/${st.queue.length}` : '0/0'}`,
                    'Subcommand: `start`·`stop` (admin) — `add`·`playnow`·`next`·`previous`·`list`·`remove`·`clear`·`status`'
                ].join('\n'))
                break
            }
        }

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('gccallplay', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'gccallplay', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['gccallplay'],
        Alias: ['gcp', 'callplay'],
        Category: ['group'],
        Owner: false, Admin: false, Premium: false, Active: true,
        onlyGroup: true, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 gccallplay',
            '',
            '\u2753 Gunakan ;;gccallplay <sub command> Untuk Memutar Audio Grup Call'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
