
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGame, setGame, clearGame } from '../../lib/fun/game-registry.js'
import { findByLid, findByNumber, cleanId } from '../../lib/handler/lid-cache.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const HEWAN = JSON.parse(readFileSync(join(__dirname, '../../lib/fun/hewan.json'), 'utf-8'))
const GAME_MS = 5 * 60 * 1000

const ROOMS_KEY = Symbol.for('lainiwakura.peragakanRooms')
function groupRooms(groupId) {
    if (!globalThis[ROOMS_KEY]) globalThis[ROOMS_KEY] = new Map()
    if (!globalThis[ROOMS_KEY].has(groupId)) globalThis[ROOMS_KEY].set(groupId, new Map())
    return globalThis[ROOMS_KEY].get(groupId)
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
function genCode(map) {
    for (let i = 0; i < 100; i++) {
        let code = ''
        for (let j = 0; j < 4; j++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
        if (!map.has(code)) return code
    }
    return 'X' + Date.now().toString(36).toUpperCase().slice(-3)
}

function memberFromMsg(msg) {
    const lid = cleanId(msg.senderLid || '')
    const number = cleanId(msg.senderNumber || '')
    const name = msg.pushName || findByLid(lid)?.name || findByNumber(number)?.name || 'Pemain'
    const jid = msg.sender || (lid ? `${lid}@lid` : (number ? `${number}@s.whatsapp.net` : ''))
    return { lid, number, name, jid }
}
function sameMember(a, b) {
    if (!a || !b) return false
    if (a.lid && b.lid && a.lid === b.lid) return true
    if (a.number && b.number && a.number === b.number) return true
    return false
}
function findMyRoom(groupId, me) {
    for (const room of groupRooms(groupId).values()) {
        if (room.members.some(m => sameMember(m, me))) return room
    }
    return null
}
function senderAsMember(msg) {
    return {
        lid: cleanId(msg.senderLid || ''),
        number: cleanId(msg.senderNumber || ''),
        bare: cleanId(msg.senderBare || '')
    }
}
function matchMember(room, sender) {
    return room.members.find(m =>
        (sender.lid && m.lid && sender.lid === m.lid) ||
        (sender.number && m.number && sender.number === m.number) ||
        (sender.bare && ((m.lid && sender.bare === m.lid) || (m.number && sender.bare === m.number)))
    ) || null
}
function shuffle(arr) {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]]
    }
    return a
}
function normGuess(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, '')
}

const help = (prefix) =>
    `🎭 peragakanhewan — tebak hewan yang diperagakan\n` +
    `create — bikin room · join <kode> — masuk · left — keluar\n` +
    `start — mulai ronde (host, min 2 org) · room — daftar room · delete <kode> — hapus (owner)\n` +
    `1 org meragakan cirinya, sisanya reply pesan bot buat jawab`

async function run(msg, helper) {
    try {
        const rooms = groupRooms(msg.from)
        const sub = (msg.args[0] || '').toLowerCase()
        const me = memberFromMsg(msg)

        if (sub === 'create') {
            const mine = findMyRoom(msg.from, me)
            if (mine) return msg.reply(`kamu masih di room *${mine.code}* · keluar dulu: ${msg.prefix}peragakanhewan left`)
            const code = genCode(rooms)
            rooms.set(code, {
                code, host: me, members: [me],
                createdAt: Date.now(), playing: false, gameMsgId: null
            })
            return msg.reply(
                `✅ room dibuat · kode *${code}*\n` +
                `bagi kode ini, member pakai \`${msg.prefix}peragakanhewan join ${code}\`\n` +
                `host mulai dengan \`${msg.prefix}peragakanhewan start\``
            )
        }

        if (sub === 'delete') {
            if (!msg.isOwner) return msg.reply('cuma owner yang bisa hapus room')
            const code = (msg.args[1] || '').toUpperCase()
            if (!code) return msg.reply(`contoh: ${msg.prefix}peragakanhewan delete ABC123`)
            const room = rooms.get(code)
            if (!room) return msg.reply(`room *${code}* nggak ada di grup ini`)
            if (room.playing && room.gameMsgId) clearGame(msg.from, room.gameMsgId)
            rooms.delete(code)
            return msg.reply(`room *${code}* dihapus · ${room.members.length} member`)
        }

        if (sub === 'room' || sub === 'rooms' || sub === 'list') {
            if (!rooms.size) return msg.reply(`belum ada room · bikin dulu: ${msg.prefix}peragakanhewan create`)
            const lines = [...rooms.values()].map(r =>
                `*${r.code}* — ${r.members.length} org — host: ${r.host.name}` +
                (r.playing ? ' — 🔴 berlangsung' : '')
            )
            return msg.reply(`room di grup ini:\n${lines.join('\n')}`)
        }

        if (sub === 'join') {
            const code = (msg.args[1] || '').toUpperCase()
            if (!code) return msg.reply(`contoh: ${msg.prefix}peragakanhewan join ABC123`)
            const room = rooms.get(code)
            if (!room) return msg.reply(`room *${code}* nggak ada · cek daftar: ${msg.prefix}peragakanhewan room`)
            const mine = findMyRoom(msg.from, me)
            if (mine) return msg.reply(`kamu masih di room *${mine.code}* · keluar dulu: ${msg.prefix}peragakanhewan left`)
            if (room.members.some(m => sameMember(m, me))) return msg.reply('kamu udah di room ini')
            room.members.push(me)
            return msg.reply(
                `👋 *${me.name}* masuk room *${code}* ` +
                `(${room.members.length} member)\n` +
                (room.playing ? '⚠️ Lagi ada ronde berlangsung — ikut ronde berikutnya ya.' : `Tunggu host *${msg.prefix}peragakanhewan start*`)
            )
        }

        if (sub === 'left' || sub === 'leave') {
            const room = findMyRoom(msg.from, me)
            if (!room) return msg.reply('Lo gak di room manapun di grup ini.')
            const wasHost = sameMember(room.host, me)
            const curGame = room.playing && room.gameMsgId ? getGame(msg.from, room.gameMsgId) : null
            const wasActor = !!(curGame?.actor && sameMember(curGame.actor, me))
            room.members = room.members.filter(m => !sameMember(m, me))
            if (!room.members.length) {
                if (room.gameMsgId) clearGame(msg.from, room.gameMsgId)
                rooms.delete(room.code)
                return msg.reply(`🚪 Lo keluar — room *${room.code}* kosong, otomatis dihapus.`)
            }
            if (wasHost) room.host = room.members[0]
            if (wasActor && room.gameMsgId) {
                clearGame(msg.from, room.gameMsgId)
                room.playing = false
                room.gameMsgId = null
                await msg.client.message.send(msg.from, `⏹️ Peraga keluar — ronde dibatalkan. Host bisa *${msg.prefix}peragakanhewan start* lagi.`, msg.opsiReply()).catch(() => {})
            }
            return msg.reply(`🚪 Lo keluar dari room *${room.code}* (${room.members.length} member tersisa)`)
        }

        if (sub === 'start') {
            const room = findMyRoom(msg.from, me)
            if (!room) return msg.reply(`Lo belum masuk room. Join dulu: ${msg.prefix}peragakanhewan join <kode>`)
            if (!sameMember(room.host, me)) return msg.reply(`❌ Cuma host (*${room.host.name}*) yang boleh start.`)
            if (room.playing) return msg.reply('⚠️ Ronde lagi jalan. Tunggu sampe ada yang bener / ronde berakhir.')
            if (room.members.length < 2) return msg.reply('Minimal *2 org* di room biar bisa main (1 peraga, 1 penebak).')

            const order = shuffle(room.members)
            const actor = order[0]
            const guessers = order.slice(1)

            const hewanList = Object.values(HEWAN)
            const hewan = hewanList[Math.floor(Math.random() * hewanList.length)]
            const answer = normGuess(hewan)

            const peragaText =
                `🎭 *PERAGAKAN HEWAN — PERAGA*\n\n` +
                `Kamu orang yang *MERAGAKAN* ciri-ciri hewan.\n` +
                `Tugas kamu: sebutkan ciri-ciri hewan — bunyi, sifat, makanan, minuman, dll — ke semua orang lewat chat biasa.\n\n` +
                `Hewan yang kamu dapatkan: *${hewan}*\n\n` +
                `⚠️ JANGAN sebut nama hewannya langsung!`
            const nebakText =
                `🎭 *PERAGAKAN HEWAN*\n\n` +
                `Tebak hewan yang di ragakan oleh *${actor.name}*.\n` +
                `Reply pesan ini untuk menjawab nama hewannya!`

            let sent
            try {
                sent = await msg.client.message.send(msg.from, {
                    sbpr: [
                        { recipients: [actor.jid], text: peragaText },
                        { recipients: guessers.map(g => g.jid), text: nebakText }
                    ]
                })
            } catch (e) {
                logError('peragakanhewan-send', e)
                return msg.reply(`❌ Gak bisa kirim pesan game: ${e.message}`)
            }
            const msgId = sent?.id ?? sent?.key?.id
            if (!msgId) return msg.reply('❌ Gak dapet id pesan game — coba lagi.')

            room.playing = true
            room.gameMsgId = msgId
            const game = {
                type: 'peragakanhewan',
                msgId, answer, hewan, actor, roomCode: room.code,
                timers: [], endTimer: null,
                onGuess: async (gmsg) => {
                    if (getGame(msg.from, msgId) !== game) return
                    const sender = senderAsMember(gmsg)
                    const member = matchMember(room, sender)
                    if (!member) return
                    if (sameMember(member, actor)) return

                    const guess = normGuess(gmsg.body)
                    if (!guess) return

                    if (guess === answer) {
                        clearGame(msg.from, msgId)
                        room.playing = false
                        room.gameMsgId = null
                        let koinInfo = ''
                        try {
                            const { hadiahGameAcak, tambahKoin, formatKoin } = await import('../../lib/function/koin.js')
                            const hadiah = hadiahGameAcak()
                            const saldo = tambahKoin(gmsg.senderNumber || gmsg.senderBare || '', hadiah)
                            try {
                                const { addExp } = await import('../../lib/handler/lid-cache.js')
                                addExp(gmsg.senderNumber || gmsg.senderBare || '', 40)
                            } catch { }
                            if (saldo != null) koinInfo = `\n💰 Koin +${formatKoin(hadiah)} (saldo *${formatKoin(saldo)}*)`
                        } catch { }
                        await msg.client.message.send(msg.from,
                            `🎉 *BENAR!* *${member.name}* menjawab: *${hewan.toUpperCase()}*\n` +
                            `Yang meragakan: *${actor.name}* 🎭` + koinInfo,
                            { quote: gmsg.key }).catch(() => {})
                        return
                    }
                    await gmsg.react('❌').catch(() => {})
                }
            }
            game.endTimer = setTimeout(async () => {
                if (getGame(msg.from, msgId) !== game) return
                clearGame(msg.from, msgId)
                room.playing = false
                room.gameMsgId = null
                await msg.client.message.send(msg.from,
                    `⏰ Waktu habis!\nJawabannya: *${hewan.toUpperCase()}*\nYang meragakan: *${actor.name}* 🎭\n\nMau lanjut? *${msg.prefix}peragakanhewan start*`, msg.opsiReply()).catch(() => {})
            }, GAME_MS)
            setGame(msg.from, game)

            const roster = room.members.map(m => (sameMember(m, actor) ? `🎭 ${m.name}` : m.name)).join(', ')
            return msg.client.message.send(msg.from,
                `🚀 *Ronde dimulai!*\nRoom: *${room.code}* — ${room.members.length} org\n` +
                `Member: ${roster}\n\n` +
                `Yang meragakan: *${actor.name}*\n` +
                `Penebak: ${guessers.map(g => g.name).join(', ')}\n` +
                `⏳ 5 menit — reply pesan bot buat jawab!`, msg.opsiReply())
        }

        return msg.reply(helper.help.join('\n'))
    } catch (err) {
        if (debugAktif()) logError('peragakanhewan', err)
        await msg.reply(balasError(msg, 'peragakanhewan', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['peragakanhewan'],
        Alias: ['peragakan', 'phewan', 'ragakhewan', 'ph'],
        Category: ['fun'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 \ud835\udd5d\ud835\udd56\ud835\udd63\ud835\udd52\ud835\udd58\ud835\udd52\ud835\udd5c\ud835\udd52\ud835\udd5b\ud835\udd57\ud835\udd56\ud835\udd68\ud835\udd52\ud835\udd5b',
            '',
            '\u2753 Gunakan ;;peragakanhewan <sub command> Di Dalam Grup',
            '\ud83c\udfad Sub Command: create, join <kode>, room, left, start',
            '\ud83d\udd11 Start Hanya Bisa Oleh Host Room'
        ],
        proses: ['\u23f3 Sedang Menyiapkan Game, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
