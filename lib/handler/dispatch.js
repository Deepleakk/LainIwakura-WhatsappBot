import { findByNumber, findByLid } from './lid-cache.js'
import { getUser } from './fetchuser.js'
/**
 * dispatch.js — gate + eksekusi command.
 * Dipisah dari handler.js biar bisa ke-reload via loadCommands()
 * tanpa restart penuh. socket.js dynamic-import file ini tiap pesan.
 */
import { proto } from 'zapo-js'
import { getConfig } from './session-config.js'
import { commands, similarityList } from './commandLoader.js'
import { isRateLimited } from './antispam.js'
import { handleMuteGuard } from './muteguard.js'
import { handleLockdown } from './lockdown.js'
import { handleAntibug } from './antibug.js'
import { consumeToken } from './fetchuser.js'
import { logError, buildErrorReport, logBox } from './log.js'
import { commandNsfw, nsfwBoleh } from './nsfw.js'
import { modeBoleh, onlyAdminBlokir, MODE_BUTUH_ADMIN } from './access.js'
import { getGroup, isGroupAdmin } from './groupfetch.js'
import { handleAntiLink } from './antilink.js'
import { handleAntiTagSw } from './antitagsw.js'
import { handleAntibot } from './antibot.js'
import { catatAktivitasMember } from './sider.js'
import { cekSewaSaatPesan } from './sewa.js'
import { cariStickerCmd, cariReactCmd } from './cmd-shortcut.js'
import { pathAset } from '../function/asset.js'
import { denganKonteksCommand } from './autoquote.js'

export async function dispatch(msg) {
    // SHORTCUT (reactcmd / stickercmd): jalankan command seolah user mengetik
    // command itu sambil REPLY pesan target — msg.quoted, msg.reply, msg.react
    // semua mengarah ke pesan target (lihat shortcut-msg.js).
    if (!msg.isCmd) {
        const reactMsg = msg.message?.reactionMessage
        if (reactMsg?.text && reactMsg?.key?.id) {
            const cmdReact = cariReactCmd(reactMsg.text)
            if (cmdReact) {
                try {
                    const { pesanShortcutReact } = await import('./shortcut-msg.js')
                    const hasil = await pesanShortcutReact(msg, cmdReact)
                    if (hasil) msg = hasil
                } catch (err) { logError('shortcut-react', err) }
            }
        }
        if (!msg.isCmd) {
            const cmdSticker = cariStickerCmd(msg)
            if (cmdSticker) {
                try {
                    const { pesanShortcutSticker } = await import('./shortcut-msg.js')
                    const hasil = pesanShortcutSticker(msg, cmdSticker)
                    if (hasil) msg = hasil
                } catch (err) { logError('shortcut-sticker', err) }
            }
        }
    }

    const { isCmd, command, isOwner } = msg

    // ANTI-BUG (AnchorGuard) — PALING AWAL (semua chat: GRUP & PRIVATE): pesan bug/
    // crash payload DIHAPUS UNTUK SAYA (app-state, tanpa revoke), lalu pesannya GA
    // DIPROSES sama sekali (langsung return) biar handler/media ga nyentuh payload.
    try {
        if (await handleAntibug(msg)) return
    } catch (err) { logError('antibug', err) }

    if (msg.isGroup) {
        // TOTAL LOCKDOWN (owner): selain owner → pesannya DIHAPUS (hapus-untuk-saya +
        // revoke) & dibales fake error "ERR: cant send message...". Non-admin udah
        // keblokir duluan sama announcement WA (dipasang pas .totallockdown on).
        try { if (await handleLockdown(msg)) return } catch (err) { logError('lockdown', err) }
        try { if (await cekSewaSaatPesan(msg)) return } catch (err) { logError('sewa', err) }
        try { catatAktivitasMember(msg) } catch {}
        try { if (await handleAntiTagSw(msg)) return } catch (err) { logError('antitagsw', err) }
        try { if (await handleAntibot(msg)) return } catch (err) { logError('antibot', err) }
        // BUNGKAM: pesan orang yg dibungkam / grup mode bungkam-all → hapus pake
        // dmsg, lalu STOP — pesannya GA DIPROSES (dulu command-nya tetep jalan
        // walau bubble-nya kehapus: mute bisa dibobol dgn kirim viewonce/dll).
        try { if (await handleMuteGuard(msg)) return } catch (err) { logError('muteguard', err) }
        // ANTI-LINK: link sesuai setelan grup → pesan dihapus + warn (owner/admin
        // mengikuti aturan Admingetwarned). Command (mis. .ssweb URL) ga ikut.
        try { if (await handleAntiLink(msg)) return } catch (err) { logError('antilink', err) }
        // ANTI-LOUD-STICKER: stiker bersuara diukur peak dB (ffmpeg) → lewat
        // batas grup, pesannya dihapus.
        try {
            const { handleAntiLoud } = await import('./antiloud.js')
            if (await handleAntiLoud(msg)) return
        } catch (err) { logError('antiloud', err) }
        // ANTI-TOXIC: kata terlarang per grup → pesan dihapus (dmsg) + notif.
        try {
            const { handleAntiToxic } = await import('./antitoxic.js')
            if (await handleAntiToxic(msg)) return
        } catch (err) { logError('antitoxic', err) }
        // ANTI-NSFW: scan foto grup (api-cloud nsfwscan, rate limit 10 dtk).
        try {
            const { handleAntiNsfw } = await import('./antinsfw.js')
            if (await handleAntiNsfw(msg)) return
        } catch (err) { logError('antinsfw', err) }

        // BRIDGE GAME: laporan skor dari HTML (flappy) → langsung kasih hadiah.
        try {
            const { bacaSkorBridge, beriHadiahFlappy, beriHadiahMinesweeper } = await import('../../commands/fun/flappyskor.js')
            const laporan = bacaSkorBridge(msg)
            if (laporan) {
                const userId = msg.senderBare || msg.senderNumber || msg.senderLid
                const { addExp } = await import('./lid-cache.js')
                if (laporan.game === 'minesweeper') {
                    const h = beriHadiahMinesweeper(userId, laporan.nilai)
                    if (h.ok) {
                        const exp = addExp(userId, Math.max(5, h.tile * 2))
                        await msg.client.message.send(msg.from, {
                            conversation: `minesweeper ${h.tile} kotak · +${h.koin} koin · +${h.token} token` +
                                (exp ? ` · ⭐ +${exp.levelUp ? `level ${exp.newLevel}!` : 'exp'}` : '')
                        }, msg.opsiReply()).catch(() => {})
                    }
                } else {
                    const h = beriHadiahFlappy(userId, laporan.nilai)
                    if (h.ok) {
                        const exp = addExp(userId, Math.max(5, h.poin * 3))
                        await msg.client.message.send(msg.from, {
                            conversation: `skor ${h.poin} · +${h.koin} koin · +${h.token} token` +
                                (exp ? ` · ⭐ +${exp.levelUp ? `level ${exp.newLevel}!` : 'exp'}` : '')
                        }, msg.opsiReply()).catch(() => {})
                    }
                }
                return
            }
        } catch (err) { logError('game-bridge', err) }

        // AFK: interaksi apa pun dari user AFK → batal + hadiah; kalau ada yang
        // nge-tag/reply user AFK → kasih tahu (owner 2026-12-14).
        try {
            const { handleAfkBatal, handleTagAfk } = await import('./afk.js')
            await handleAfkBatal(msg)
            if (await handleTagAfk(msg)) return
        } catch (err) { logError('afk', err) }
    }

    // GAMES: nangkep reply tebakan user (non-command). Cek SEBELUM gate
    // mode/owner karena tebakan game dikirim semua user.
    if (!isCmd) {
        // TARUHAN nunggu jawaban (mis. `;;tebakdadu 3` lalu user balas "2000")
        // — dicek SEBELUM game guess biar angka taruhan nggak dianggap jawaban.
        try {
            const { handleTaruhan } = await import('../fun/taruhan.js')
            if (await handleTaruhan(msg)) return
        } catch (err) { logError('taruhan', err) }
        try {
            const { handleGameGuess } = await import('../fun/game-registry.js')
            await handleGameGuess(msg)
        } catch { /* game-registry belum ada / error */ }

        // AUTORESPOND: balas kata tertentu dari database/autorespond.json.
        // (permintaan owner 2026-12-31) — dicek paling akhir biar game/AFK
        // tetap duluan, tapi tetap sebelum pesan non-command dibuang.
        try {
            const { tanganiAutorespond } = await import('./autorespond.js')
            if (await tanganiAutorespond(msg)) return
        } catch (err) { logError('autorespond', err) }

        return
    }

    const drop = (why) => logBox('Dispatch', [`. ${command} dibuang — ${why}`])

    const Settings = getConfig()?.ConfigBot?.Settings ?? {}
    const mode = Settings.Mode ?? 'self'
    const cmd = commands.get(command)

    // grup (buat OnlyAdmin) — dibaca sekali
    const gGrup = msg.isGroup ? getGroup(msg.from) : null

    // isAdmin LAZY — query live hanya kalo gate butuh (command Admin, mode
    // admin/selfadmin*, atau grup OnlyAdmin)
    const needAdmin = !isOwner && msg.isGroup && !msg._blacklisted && (
        !!cmd?.meta?.Admin
        || MODE_BUTUH_ADMIN.includes(mode)
        || gGrup?.OnlyAdmin === true
    )
    if (needAdmin && !msg.isAdmin) {
        try {
            msg.isAdmin = await isGroupAdmin(msg.client, msg.from, msg.senderLid, msg.senderBare)
        } catch { msg.isAdmin = false }
    }

    if (mode !== 'public' && !modeBoleh(mode, msg)) {
        return drop(`mode ${mode}, sender bukan akses`)
    }

    // ONLYADMIN: grup bisa batasi bot cuma buat admin grup (owner tetap boleh)
    if (onlyAdminBlokir(gGrup, msg)) {
        return drop('onlyadmin grup aktif, sender bukan admin')
    }

    // GROUP ONLY: setting `ConfigBot.Settings.OnlyGroup` (diatur `;;grouponly`)
    // — bot cuma nanggapi di grup. Dicek SETELAH mode, SEBELUM gate lain, supaya
    // chat pribadi diabaikan total walau command-nya Active.
    if (Settings.OnlyGroup === true && !msg.isGroup) {
        // Private tetap "kedeteksi" (guard anticall/antibug jalan di level event),
        // tapi command dari non-owner TIDAK dilayani dan nggak dibales apa-apa.
        // Owner bebas total. (owner 2026-12-14: cukup gitu, nggak perlu meta baru)
        if (msg.isOwner !== true) return drop('OnlyGroup aktif — private non-owner diabaikan')
    }

    // PRIVATE ONLY: kebalikannya OnlyGroup (`;;privateonly`). Owner bebas.
    if (Settings.OnlyPrivate === true && msg.isGroup) {
        if (msg.isOwner !== true) return drop('OnlyPrivate aktif — grup non-owner diabaikan')
    }

    // BOT HARUS ADMIN: command yang butuh akses admin grup (kick/promote/mute/
    // close/open/setgc*/delete/setgcephemeral/setgctheme) nggak ada gunanya kalau
    // bot-nya bukan admin — WA bakal nolak aksinya. Balasnya WAJIB persis
    // pesan dari lib/handler/botadmin.js.
    if (cmd?.meta?.BotAdmin === true && msg.isGroup) {
        const { tolakKalauBotBukanAdmin } = await import('./botadmin.js')
        if (await tolakKalauBotBukanAdmin(msg)) return drop('bot bukan admin grup')
    }

    // Cek status banned user (owner bypass)
    const senderKey = msg.senderNumber || msg.senderBare
    const userRec = (senderKey && findByNumber(senderKey)) || (msg.senderLid && findByLid(msg.senderLid)) || (senderKey && getUser(senderKey))
    if (!isOwner && userRec?.Banned) {
        return drop(`user di-banned (${senderKey || msg.senderLid || ''})`)
    }

    if (msg._blacklisted && !isOwner) return drop('blacklist gc — bukan owner')
    if (isRateLimited(msg)) return drop('rate limit')

    if (!cmd) {
        const best = Settings.Similarity === false ? null : (similarityList(command, 1)[0] ?? null)
        drop(`command gak terdaftar (total ${commands.size})${best ? ` — maksudnya '${msg.prefix}${best.key}'?` : ''}`)
        if (!best) return
        try {
            const botName = getConfig()?.ConfigBot?.Bot?.Name || 'Bot'
            const guess = `${msg.prefix}${best.key}`
            const locMsg = {
                name: `--- 「 ${botName} 」 ---`,
                address: `Command ${command} gak ada • similarity ${best.score}%`
            }
            try {
                const { readFileSync } = await import('node:fs')
                const sharp = (await import('sharp')).default
                locMsg.jpegThumbnail = await sharp(readFileSync(pathAset('landscape2')))
                    .resize(300, 170).jpeg({ quality: 80 }).toBuffer()
            } catch { /* tanpa thumbnail */ }
            return await msg.client.message.send(msg.from, {
                buttonsMessage: {
                    headerType: proto.Message.ButtonsMessage.HeaderType.LOCATION,
                    locationMessage: locMsg,
                    contentText: `❌ *Command ${command} gak tersedia*\nDid You Mean *${guess}*? (similarity ${best.score}%)`,
                    footerText: botName,
                    buttons: [{
                        buttonId: guess,
                        buttonText: { displayText: `Jalankan ${guess}` },
                        type: proto.Message.ButtonsMessage.Button.Type.RESPONSE
                    }]
                }
            }, msg.opsiReply())
        } catch (err) { logError('similarity card', err); return }
    }

    const { meta, run } = cmd
    if (!meta.Active) return drop('meta.Active = false')

    // NSFW GATE: CUMA buat grup (wajib `.nsfw on`). Di private chat command
    // NSFW bisa dipanggil kayak command biasa.
    if (commandNsfw(meta) && !nsfwBoleh(msg)) {
        await msg.react('🔞').catch(() => {})
        return msg.reply(
            msg.isGroup
                ? `🔞 Command *${command}* masuk kategori NSFW dan lagi nonaktif di grup ini.\n` +
                  `Aktifkan dulu: \`${msg.prefix}nsfw on\``
                : `🔞 Command *${command}* kategori NSFW khusus *owner / user premium* di private chat.`
        )
    }

    if (meta.onlyGroup && !msg.isGroup) return msg.reply('Command ini hanya bisa di grup.')
    if (meta.onlyPrivate && !msg.isPrivate) return msg.reply('Command ini hanya bisa di private.')

    if (!isOwner) {
        if (meta.Owner) return msg.reply('Command ini khusus owner.')
        if (meta.Admin && !msg.isAdmin) return msg.reply('Command ini khusus admin grup.')
        if (meta.Premium && !msg.isPremium) return msg.reply('Command ini khusus user premium.')
        if (Settings.Token?.Active && meta.Token > 0) {
            const ok = consumeToken(msg.sender, meta.Token)
            if (!ok) return msg.reply('Token kamu habis. Reset jam ' + Settings.TokenResetTime + '.')
        }
    }

    const autotype = !!Settings.AutoType
    let typer = null
    if (autotype) {
        const poke = () => msg.client?.presence?.sendChatstate?.(msg.from, { state: 'composing' }).catch(() => {})
        poke()
        typer = setInterval(poke, 4000)
    }
    try {
        // konteks command → semua kiriman ke chat ini otomatis dapat quote
        // lewat replytype (termasuk stiker/manual send tanpa opsiReply)
        await denganKonteksCommand(msg, () => run(msg))
    } catch (err) {
        logError(`Command Execution [${command}]`, err)
        await msg.react('❌').catch(() => {})
        await msg.reply(buildErrorReport(msg, command, err)).catch(() => {})
    } finally {
        if (typer) clearInterval(typer)
        if (autotype) msg.client?.presence?.sendChatstate?.(msg.from, { state: 'paused' }).catch(() => {})
        // Command gambar/canvas nahan memori native (Skia/libvips) yang ga
        // ikut V8 GC. Kalau RSS udah lewat ambang, balikin sekarang.
        try {
            const { rssMb, trimCepat, trimMemori } = await import('./memori.js')
            // gc ringan tiap command (tanpa jeda, ga bikin lag) → heap tetap
            // rata. Trim penuh cuma kalau RSS udah tinggi.
            trimCepat()
            if (rssMb() >= 130) void trimMemori()
        } catch { /* memori opsional */ }
    }
}
