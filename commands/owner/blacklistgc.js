import { readFileSync } from 'node:fs'
import { proto } from 'zapo-js'
import { getAllGroups, getGroup, updateGroup, upsertGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'
import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { pathAset } from '../../lib/function/asset.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const rawArg = String(msg.args?.[0] ?? '').trim()
        const botName = getConfig()?.ConfigBot?.Bot?.Name || 'Bot'

        let targetJid = null
        if (rawArg.endsWith('@g.us')) {
            targetJid = rawArg
        } else if ((rawArg === 'on' || rawArg === 'off') && msg.isGroup) {
            targetJid = msg.from
        }

        if (targetJid) {
            let g = getGroup(targetJid)
            if (!g) {
                try { await fetchGroupInfo(msg.client, targetJid) } catch {}
                g = getGroup(targetJid)
            }

            let newStatus
            if (rawArg === 'on') newStatus = true
            else if (rawArg === 'off') newStatus = false
            else newStatus = !(g?.Blacklisted ?? false)

            if (g) updateGroup(targetJid, { Blacklisted: newStatus })
            else upsertGroup(targetJid, '', { Blacklisted: newStatus })

            const name = g?.Subject || g?.GroupName || targetJid
            await msg.react(newStatus ? '🔒' : '✅').catch(() => {})
            return msg.reply(newStatus
                ? `🔒 blacklist on · ${name}\nBot Tidak Menerima Command Dan Tidak Mengirim Pesan Ke Grup Ini`
                : `✅ blacklist off · ${name}\ngrup kembali normal`)
        }

        if (msg.isGroup && !getGroup(msg.from)) {
            try { await fetchGroupInfo(msg.client, msg.from) } catch {}
        }

        const allGroups = getAllGroups()
        const blacklisted = allGroups.filter(g => !!g.Blacklisted)
        const normal = allGroups.filter(g => !g.Blacklisted)

        const blRows = blacklisted.length > 0 ? blacklisted.map((g, i) => ({
            title: `${i + 1}. ${(g.Subject || g.GroupName || g.GroupJid).slice(0, 45)}`,
            description: `🔒 Blacklisted — Tap untuk Hapus Blacklist`,
            id: `${msg.prefix}blacklistgc ${g.GroupJid}`
        })) : [{
            title: '(Tidak ada grup di-blacklist)',
            description: 'Semua grup saat ini aktif normal',
            id: 'noop'
        }]

        const normRows = normal.length > 0 ? normal.map((g, i) => ({
            title: `${i + 1}. ${(g.Subject || g.GroupName || g.GroupJid).slice(0, 45)}`,
            description: `✅ Normal — Tap untuk Tambah Blacklist`,
            id: `${msg.prefix}blacklistgc ${g.GroupJid}`
        })) : [{
            title: '(Semua grup di-blacklist)',
            description: 'Tidak ada grup normal tersisa',
            id: 'noop'
        }]

        let thumb = null
        try {
            const sharp = (await import('sharp')).default
            thumb = await sharp(readFileSync(pathAset('landscape1')))
                .resize(300, 170)
                .jpeg({ quality: 80 })
                .toBuffer()
        } catch {}

        await msg.client.message.send(msg.from, {
            buttonsMessage: {
                headerType: proto.Message.ButtonsMessage.HeaderType.LOCATION,
                locationMessage: {
                    degreesLatitude: 0,
                    degreesLongitude: 0,
                    name: `--- 「 ${botName} Blacklist Manager 」 ---`,
                    address: `🔒 ${blacklisted.length} Blacklist — ✅ ${normal.length} Normal`,
                    ...(thumb ? { jpegThumbnail: thumb } : {})
                },
                contentText: `📋 *Kelola Blacklist Grup*\n\n` +
                             `Pilih grup pada menu di bawah:\n` +
                             `*Garis Atas*: Grup yang sudah di-blacklist (tap untuk unblacklist)\n` +
                             `*Garis Bawah*: Grup yang belum di-blacklist (tap untuk blacklist)\n\n` +
                             `_Grup yang di-blacklist tidak menerima command dan bot tidak mengirim pesan ke sana._`,
                footerText: `✦ ${botName}`,
                buttons: [
                    {
                        buttonId: 'btn_select_bl',
                        buttonText: { displayText: '📋 Pilih Grup' },
                        type: 1,
                        nativeFlowInfo: {
                            name: 'single_select',
                            paramsJson: JSON.stringify({
                                title: '📋 Daftar Grup',
                                sections: [
                                    {
                                        highlight_label: `${blacklisted.length} Grup`,
                                        rows: blRows
                                    },
                                    {
                                        highlight_label: `${normal.length} Grup`,
                                        rows: normRows
                                    }
                                ]
                            })
                        }
                    }
                ]
            }
        }, msg.opsiReply())

        await msg.react('📋').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('blacklistgc', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'blacklistgc', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['blacklistgc'],
        Alias: ['blackgc', 'blacklist'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 blacklistgc',
            '',
            '❓ Mengatur Daftar Grup Hitam',
            '📌 Contoh: <prefix>blacklistgc <link|reply>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
