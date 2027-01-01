import { readFileSync } from 'node:fs'
import { proto } from 'zapo-js'
import { getAllGroups, getGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'
import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { pathAset } from '../../lib/function/asset.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const botName = getConfig()?.ConfigBot?.Bot?.Name || 'Bot'

        if (msg.isGroup && !getGroup(msg.from)) {
            try { await fetchGroupInfo(msg.client, msg.from) } catch {}
        }

        const allGroups = getAllGroups()
        const blacklisted = allGroups.filter(g => !!g.Blacklisted)
        const normal = allGroups.filter(g => !g.Blacklisted)

        if (!allGroups.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('belum ada grup tercatat')
        }

        const normRows = normal.length > 0 ? normal.map((g, i) => ({
            title: `${i + 1}. ${(g.Subject || g.GroupName || g.GroupJid).slice(0, 45)}`,
            description: `✅ normal · ${g.Size || '?'} member`,
            id: 'noop'
        })) : [{
            title: '(Semua grup di-blacklist)',
            description: 'Tidak ada grup normal tersisa',
            id: 'noop'
        }]

        const blRows = blacklisted.length > 0 ? blacklisted.map((g, i) => ({
            title: `${i + 1}. ${(g.Subject || g.GroupName || g.GroupJid).slice(0, 45)}`,
            description: `🔒 blacklist · ${g.Size || '?'} member`,
            id: 'noop'
        })) : [{
            title: '(Tidak ada grup di-blacklist)',
            description: 'Semua grup saat ini aktif normal',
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
                    name: `--- 「 ${botName} Group List 」 ---`,
                    address: `✅ ${normal.length} aktif · 🔒 ${blacklisted.length} blacklist`,
                    ...(thumb ? { jpegThumbnail: thumb } : {})
                },
                contentText: `📋 daftar grup bot · ${allGroups.length} grup\n${normal.length} aktif · ${blacklisted.length} blacklist`,
                footerText: `✦ ${botName}`,
                buttons: [
                    {
                        buttonId: 'btn_select_groups',
                        buttonText: { displayText: '📋 Pilih Grup' },
                        type: 1,
                        nativeFlowInfo: {
                            name: 'single_select',
                            paramsJson: JSON.stringify({
                                title: '📋 Daftar Grup',
                                sections: [
                                    {
                                        highlight_label: `${normal.length} Grup Aktif`,
                                        rows: normRows
                                    },
                                    {
                                        highlight_label: `${blacklisted.length} Blacklist`,
                                        rows: blRows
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
        if (debugAktif()) logError('listgroup', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'listgroup', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['listgroup'],
        Alias: ['listgc', 'groups', 'grouplist'],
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
            '\u2318 listgroup',
            '',
            '❓ Menampilkan Daftar Grup',
            '📌 Contoh: <prefix>listgroup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
