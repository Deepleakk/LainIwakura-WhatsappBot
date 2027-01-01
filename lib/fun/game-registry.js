/**
 * game-registry.js — registry game tebak-tebakan antar pesan.
 *
 * Registry disimpan di globalThis supaya TETAP hidup walau command file
 * ke-reload (.reload / loadCommands). Session: chatId -> game[] (MULTI per
 * chat — tebakkata + peragakanhewan bisa jalan bareng; reply jatuh ke game
 * yang msgId-nya cocok).
 *
 * game = { msgId, answer, onGuess, type?, timers?, endTimer?, ... }
 */

const KEY = Symbol.for('lainiwakura.gameSessions')

function sessions() {
    if (!globalThis[KEY]) globalThis[KEY] = new Map()
    return globalThis[KEY]
}

/** semua game aktif di chat (array, bisa kosong) */
export function getGames(chatId) {
    return sessions().get(chatId) ?? []
}

/**
 * ambil 1 game. msgId dikasih → wajib match; tanpa msgId → game PERTAMA
 * (kompat sama panggilan lama `getGame(chatId)`).
 */
export function getGame(chatId, msgId) {
    const list = getGames(chatId)
    if (!list.length) return null
    if (msgId !== undefined && msgId !== null) {
        return list.find(g => g.msgId === msgId) ?? null
    }
    return list[0] ?? null
}

/** daftarkan game (upsert by msgId — re-set game yang sama menimpa) */
export function setGame(chatId, game) {
    const list = [...getGames(chatId)]
    const i = list.findIndex(g => g.msgId === game.msgId)
    if (i >= 0) list[i] = game
    else list.push(game)
    sessions().set(chatId, list)
}

/**
 * tutup game + bersihin timer. msgId dikasih → cuma game itu; tanpa msgId →
 * game pertama (kompat sama panggilan lama `clearGame(chatId)`).
 */
export function clearGame(chatId, msgId) {
    const list = getGames(chatId)
    if (!list.length) return
    const idx = (msgId !== undefined && msgId !== null)
        ? list.findIndex(g => g.msgId === msgId)
        : 0
    if (idx < 0) return
    const g = list[idx]
    if (g?.timers) {
        for (const t of g.timers) clearInterval(t)
    }
    if (g?.endTimer) clearTimeout(g.endTimer)
    const next = list.filter((_, i) => i !== idx)
    if (next.length) sessions().set(chatId, next)
    else sessions().delete(chatId)
}

/**
 * Handle semua reply user ke pesan game. Dipanggil dispatch.js buat
 * non-command message. Loop semua game di chat → yang msgId-nya sama dengan
 * id pesan yang di-reply yang menangani (bukan cuma game pertama).
 */
export function handleGameGuess(msg) {
    const q = msg.quoted
    if (!q?.id || !msg.from) return
    for (const g of getGames(msg.from)) {
        if (q.id === g.msgId && g.answer && g.onGuess) return g.onGuess(msg)
    }
}
