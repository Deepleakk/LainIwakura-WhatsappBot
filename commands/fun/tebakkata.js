import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { clearGame, getGame, getGames, setGame } from '../../lib/fun/game-registry.js'
import { adalahNyerah } from '../../lib/fun/tebak-game.js'
import { getUser, upsertUser } from '../../lib/handler/fetchuser.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const WORDS = JSON.parse(readFileSync(join(__dirname, '../../lib/fun/tebakkata.json'), 'utf-8'))
const GAME_MS = 60000

const pickWord = () => {
    const vals = Object.values(WORDS)
    return vals[Math.floor(Math.random() * vals.length)]
}

function shuffleWord(word) {
    const a = word.split('')
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
    }
    const s = a.join('')
    return s === word ? shuffleWord(word) : s
}

function renderHint(word, revealed) {
    return word.split('').map((c) => (revealed.has(c) ? c : '_')).join(' ')
}

function normalize(s) {
    return String(s || '').toLowerCase().trim().replace(/\s+/g, '')
}

async function hadiahPemenang(gmsg) {
    const winnerKey = gmsg.senderNumber || gmsg.senderBare || ''
    let tokenInfo = ''
    let koinInfo = ''

    try {
        const u = getUser(winnerKey)
        if (u && u.Token !== -1) {
            const reward = 150 + Math.floor(Math.random() * 101)
            const next = Number(u.Token ?? 0) + reward
            upsertUser(winnerKey, { Token: next })
            tokenInfo = `\n🪙 Token +${reward} (${u.Token ?? 0} → *${next}*)`
        }
    } catch (e) {
        if (debugAktif()) logError('tebakkata-token', e)
    }

    try {
        const { hadiahGameAcak, tambahKoin, formatKoin } = await import('../../lib/function/koin.js')
        const hadiah = hadiahGameAcak()
        const saldo = tambahKoin(winnerKey, hadiah)
        try {
            const { addExp } = await import('../../lib/handler/lid-cache.js')
            addExp(winnerKey, 40)
        } catch {}
        if (saldo != null) koinInfo = `\n💰 Koin +${formatKoin(hadiah)} (Saldo *${formatKoin(saldo)}*)`
    } catch (e) {
        if (debugAktif()) logError('tebakkata-koin', e)
    }

    return { tokenInfo, koinInfo, winnerKey }
}

async function tanganiTebakan({ msg, gmsg, game, word, answer, deadline, msgId }) {
    if (getGame(msg.from, msgId) !== game) return
    const guess = normalize(gmsg.body)
    if (!guess) return

    if (adalahNyerah(gmsg.body)) {
        clearGame(msg.from, msgId)
        await msg.client.message.send(msg.from, {
            conversation: `🏳️ Nyerah, Jawabannya ${answer}`
        }, { quote: gmsg.key }).catch(() => {})
        return
    }

    if (guess === answer) {
        clearGame(msg.from, msgId)
        const sisa = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
        const { tokenInfo, koinInfo } = await hadiahPemenang(gmsg)
        const winnerName = gmsg.pushName || gmsg.senderBare || 'Pemain'
        await msg.client.message.send(msg.from,
            `🎉 *BENAR!* Jawaban: *${word.toUpperCase()}*\n` +
            `🏆 ${winnerName} Menang, Sisa Waktu ${sisa} Detik` +
            tokenInfo + koinInfo,
            { quote: gmsg.key }).catch(() => {})
        return
    }

    for (const c of word) {
        if (!game.revealed.has(c)) {
            game.revealed.add(c)
            break
        }
    }
    await msg.client.message.send(msg.from, `❌ *Salah!*\nHint Baru: ${renderHint(word, game.revealed)}`, { quote: gmsg.key }).catch(() => {})
}

async function mulaiGame(msg) {
    const word = pickWord()
    const answer = normalize(word)
    const scrambled = shuffleWord(word)
    const revealed = new Set()
    revealed.add(word[0])
    revealed.add(word[word.length - 1])

    const sent = await msg.client.message.send(msg.from,
        `🎯 Tebak Kata\n\n` +
        `\`${scrambled.toUpperCase()}\`\n` +
        `${renderHint(word, revealed)}\n\n` +
        `Reply Pesan Ini Dengan Jawabanmu, 60 Detik, Balas "nyerah" Untuk Menyerah`,
        msg.opsiReply())

    const msgId = sent?.key?.id ?? sent?.id
    const deadline = Date.now() + GAME_MS
    const game = {
        type: 'tebakkata',
        pembuat: String(msg.senderLid || msg.senderBare || ''),
        answer,
        word,
        revealed,
        msgId,
        deadline,
        sender: msg.senderBare,
        hint1: false,
        hint2: false,
        timers: [],
        endTimer: null
    }

    const sendRemain = (sec) => msg.client.message.send(msg.from, `⏳ Sisa ${sec} Detik Lagi!`, msg.opsiReply()).catch(() => {})
    const t30 = setTimeout(() => {
        if (getGame(msg.from, msgId) === game) {
            sendRemain(30)
            game.revealed.add(word[1] || word[0])
        }
    }, 30000)
    const t10 = setTimeout(() => {
        if (getGame(msg.from, msgId) === game) {
            sendRemain(10)
            game.revealed.add(word[word.length - 2] || word[word.length - 1])
        }
    }, 50000)
    game.timers.push(t30, t10)

    game.endTimer = setTimeout(async () => {
        if (getGame(msg.from, msgId) !== game) return
        clearGame(msg.from, msgId)
        await msg.client.message.send(msg.from, `⏰ Waktu Habis!\nJawabannya: *${word.toUpperCase()}*`, msg.opsiReply()).catch(() => {})
    }, GAME_MS)

    game.onGuess = (gmsg) => tanganiTebakan({ msg, gmsg, game, word, answer, deadline, msgId })

    setGame(msg.from, game)
}

async function run(msg, helper) {
    try {
        const existing = getGames(msg.from).find((g) => g.type === 'tebakkata')
        if (existing) {
            return msg.reply(
                `Masih Ada Game Jalan, Sisa ${Math.max(0, Math.ceil((existing.deadline - Date.now()) / 1000))} Detik, Reply Pesan Game-Nya Untuk Menebak`
            )
        }

        await mulaiGame(msg)
    } catch (err) {
        if (debugAktif()) logError('tebakkata', err)
        await msg.reply(balasError(msg, 'tebakkata', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['tebakkata'],
        Alias: ['tebak', 'tk', 'tebak_kata'],
        Category: ['fun'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕥𝕖𝕓𝕒𝕜𝕜𝕒𝕥𝕒',
            '',
            '❓ Gunakan ;;tebakkata Untuk Memulai Game Tebak Kata',
            '💬 Reply Pesan Soalnya Dengan Jawabanmu, Balas "nyerah" Untuk Menyerah'
        ],
        proses: ['⏳ Sedang Menyiapkan Soal, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}