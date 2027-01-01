import { blacklistBypassScope } from '../socket.js'
import { openBypass } from './blacklist-bypass.js'
import { findByNumber, findByLid } from './lid-cache.js'
import { getGroup, getBlacklistJids, fetchGroupInfo, handleGroupEvent } from './groupfetch.js'
/**
 * message-handler.js — entry point tiap event message dari WA.
 * Dipisah dari handler.js biar bisa di-reload tanpa restart.
 * socket.js dynamic-import file ini tiap pesan (cache-busted via __handlerTs).
 */
import { getConfig } from './session-config.js'
import { parseMessage } from './message.js'
import { logError, logChat, logCommand, detectMessageType, logSystemMessage, JOIN_LEAVE_STUBS, logBox } from './log.js'
import { extractAndCache } from './lid-cache.js'
import { triggerChatExp } from './levelup.js'
import { trackUser } from './fetchuser.js'
import { dispatch } from './dispatch.js'

// Stub grup yang berarti keanggotaan grup berubah → metadata perlu di-fetch.
// 20 grup dibuat, 27 tambah member, 28 keluarkan, 29 jadikan admin,
// 30 cabut admin, 31 diundang, 32 keluar, 33 ganti nomor.
const STUB_GRUP = new Set([20, 27, 28, 29, 30, 31, 32, 33])

/** jid status/story — reaction WAJIB dikirim ke sini, bukan ke msg.from */
const STATUS_BROADCAST_JID = 'status@broadcast'

export async function handleMessage(event, client) {
    try {
        const msg = parseMessage(event, client)
        if (!msg) return

        const _set = getConfig()?.ConfigBot?.Settings ?? {}
        if (_set.AutoRead ?? _set.autoread) {
            client.message.sendReceipt(event, { type: 'read' }).catch(() => {})
        }

        // Probe protocolMessage masuk (mis. CHAT_THEME_SETTING) → database/log/proto-probe.jsonl
        // Ringan: cuma aktif kalau pesan ini memang protocolMessage.
        try { (await import('./proto-probe.js')).catatProtocolMasuk(event, msg) } catch {}

        // Simpan snapshot pesan sebelum ditimpa edit (buat `;;crm -edit`)
        if (msg.edited && msg.editTarget?.id) {
            try {
                if (!globalThis.__editHistory) globalThis.__editHistory = new Map()
                if (!globalThis.__editHistory.has(msg.editTarget.id)) {
                    const { default: Database } = await import('better-sqlite3')
                    const { existsSync } = await import('node:fs')
                    if (existsSync('./.auth/state.sqlite')) {
                        const db = new Database('./.auth/state.sqlite', { readonly: true })
                        const row = db.prepare('SELECT message_id, thread_jid, sender_jid, from_me, timestamp_ms, message_bytes FROM mailbox_messages WHERE message_id = ? LIMIT 1').get(msg.editTarget.id)
                        db.close()
                        if (row?.message_bytes?.length) {
                            globalThis.__editHistory.set(msg.editTarget.id, row)
                            if (globalThis.__editHistory.size > 200) {
                                const first = globalThis.__editHistory.keys().next().value
                                if (first) globalThis.__editHistory.delete(first)
                            }
                        }
                    }
                }
            } catch {}
        }

        // Jalankan caching user di background agar bot merespon pesan secepat mungkin
        setImmediate(() => {
            try { extractAndCache(event) } catch {}
            try { trackUser(msg.senderNumber || msg.senderBare, msg.senderLid) } catch {}
        })

        // SYSTEM MESSAGE (stub: join/leave/ubah grup)
        const stubType = event.messageStubType
        if (stubType) {
            let gName = ''
            if (msg.isGroup) {
                try {
                    // getGroup static import
                    gName = getGroup(msg.from)?.Subject || ''
                } catch {}
            }
            const _ss = getConfig()?.ConfigBot?.Settings ?? {}
            logSystemMessage({
                groupName: gName,
                number: msg.senderNumber || msg.senderBare,
                lid: msg.senderLid,
                stubType,
                params: event.messageStubParameters
            })
            // Notifikasi event grup (promote/demote/tambah/keluar/join link) —
            // hanya terkirim kalau jenisnya dinyalakan lewat `;;setgcnotif`.
            try {
                const { kirimNotifEvent } = await import('./gcnotif.js')
                await kirimNotifEvent(msg.client, msg, stubType, event.messageStubParameters)
            } catch { /* notif tidak boleh mengganggu alur pesan */ }
            if (JOIN_LEAVE_STUBS.has(stubType) && _ss.autoreactjoinandout && msg.key) {
                msg.client?.message?.send?.(msg.from, {
                    type: 'reaction', emoji: _ss.autoreactjoinandoutemoji || '👋', target: msg.key
                }).catch(() => {})
            }
            // Grup baru / anggota berubah: zapo TIDAK emit event 'group' buat
            // bot yang baru di-add, jadi fetch di sini — kalau nggak, grup baru
            // ga pernah masuk group.json ("kok ga fetching?").
            if (msg.isGroup && STUB_GRUP.has(stubType)) {
                fetchGroupInfo(msg.client, msg.from).catch(() => {})
                if (stubType === 27 || stubType === 28) {
                    const participants = (event.messageStubParameters ?? [])
                    handleGroupEvent(msg.client, {
                        id: msg.from,
                        participants,
                        action: stubType === 27 ? 'add' : 'remove'
                    }).catch(() => {})
                }
            }
            return
        }

        let chatType = 'Private Chat'
        let groupName = ''

        if (msg.isGroup) {
            chatType = 'Group Chat'
            try {
                // getGroup static import
                const g = getGroup(msg.from)
                groupName = g?.Subject || ''
                msg._blacklisted = getBlacklistJids().has(msg.from)
                msg.isAdmin = false
                // Grup yang belum ada di group.json → fetch sekarang (jangan
                // nunggu reconnect). Fire-and-forget biar pesan tetap cepat.
                if (!g?.Subject) fetchGroupInfo(client, msg.from).catch(() => {})
            } catch {}
        } else if (msg.isBroadcast) {
            chatType = 'Status Broadcast'
            // ── AUTOREACT SW (DISABLED / PENDING EVALUATION) ─────────────────
            // Diberhentikan karena berisiko loop dan spamming ke status sendiri
            // yang memicu banned dari WhatsApp.
        }

        const logPayload = {
            name: msg.pushName,
            number: msg.senderNumber || msg.senderBare,
            lid: msg.senderLid,
            groupName,
            messageType: detectMessageType(msg.message),
            body: msg.body
        }
        if (msg.isCmd && msg.command) {
            if (msg._blacklisted && !msg.isOwner) {
                // Jangan proses command dari non-owner di grup blacklist!
                return
            }
            const fullCmd = `${msg.prefix || ''}${msg.command}${msg.args?.length ? ' ' + msg.args.join(' ') : ''}`
            logCommand({ ...logPayload, command: fullCmd })
        } else {
            logChat({ ...logPayload, chatType })
            if (!msg._blacklisted) triggerChatExp(msg).catch(() => {})
        }

        // poll bergambar: foto yg dikirim selama sesi `.pollimg` aktif otomatis jadi opsi
        if (!msg.isCmd) {
            import('./pollimg-session.js')
                .then(({ kumpulkanPesan }) => kumpulkanPesan(msg))
                .catch(() => {})
        }

        if (msg._blacklisted && !msg.isOwner) return
        if (msg.isOwner) {
            // Owner ngirim di grup blacklist → buka LEASE kirim buat pesan INI
            // (dulu window 8 detik per grup: command yang prosesnya > 8 dtk
            // kehilangan izin di tengah jalan → "ada yang ngirim, ada yang
            // nggak"). Lease ditutup di `finally`, sepanjang apapun command-nya.
            // ALS scope tetap dipasang buat jalur send yang context-nya
            // ke-reset zapo.
            const lepasLease = msg.isGroup && msg._blacklisted
                ? openBypass(msg.from, { msgId: msg.id })
                : null
            try {
                await blacklistBypassScope.run(true, () => dispatch(msg))
            } finally {
                lepasLease?.()
            }
        } else {
            await dispatch(msg)
        }

        // AUTOAI listener — pesan grup non-command: kalau grup AutoAI on &
        // kepanggil nama persona / reply bot / di-tag → dijawab AI.
        // Fire-and-forget: ga nge-blok & error-nya diem (masuk log).
        if (msg.isGroup && !msg.isCmd && !msg._blacklisted) {
            import('../autoai/listener.js')
                .then(({ tanganiAutoAI }) => tanganiAutoAI(msg))
                .catch(() => {})
        }
    } catch (err) {
        logError('handleMessage', err)
    }
}
