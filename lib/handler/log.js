/**
 * log.js (PATCH 9.6 — split logs/ & error/)
 * Sistem logging terpusat bot — SEMUA output console & format error lewat sini.
 *
 * Struktur:
 *   database/log/logs/log-logs-{DDMMYYYY}-{HH.MM}.txt
 *       → log biasa (stdout+stderr), ditulis SEKALI saat bot berhenti (flush)
 *   database/log/error/log-error-{DDMMYYYY}-{HH.MM}.txt
 *       → khusus level warn ke atas (stderr + helper error), ditulis LIVE
 *         sepanjang bot jalan; nama file dibuat pas START → satu file per
 *         run, run berikutnya (restart) bikin file BARU.
 */

import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import config from '../../config.json' with { type: 'json' }
import { getConfigPath, getConfig } from './session-config.js'

// ─── Warna ANSI (biar log console ga putih doang) ───────────────────────────
// hormati NO_COLOR (kalo diset, output polos — buat pipe/file).
const NO_COLOR = !!process.env.NO_COLOR
const paint = (code) => (s) => NO_COLOR ? String(s) : `\x1b[${code}m${s}\x1b[0m`
export const C = {
  reset: paint('0'), bold: paint('1'), dim: paint('2'),
  red: paint('31'), green: paint('32'), yellow: paint('33'),
  blue: paint('34'), magenta: paint('35'), cyan: paint('36'),
  gray: paint('90'), white: paint('37')
}
// buang escape warna — dipake flushSessionLogs biar file .txt bersih
const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '')


function botName() {
  return config.ConfigBot?.Bot?.Name || 'Bot'
}

// ─── Box log seragam (gaya log.js) ───────────────────────────────────────────
/** Cetak log bergaya box: ╭────────❍〔 Label 〕❍────────────────╼ */
export function logBox(label, lines) {
  const arr = Array.isArray(lines) ? lines : [String(lines)]
  console.log(`${C.yellow(`╭────────❍〔 ${label} 〕❍────────────────╼`)}\n` + arr.join('\n') + '\n')
}

// Session aktif: 'Utama' atau 'Jadibot <nama sesi>' — dibaca dari scope
// config (jadibot jalan di dalam configScope → path-nya jadibot/<nama>/config.json)
function botSessionLabel() {
  try {
    const seg = (getConfigPath() || '').split('/')
    if (seg[1] === 'jadibot' && seg[2]) return `Jadibot ${seg[2]}`
  } catch { /* scope ga ada → main */ }
  return 'Utama'
}

// ─── Format nama file: log-{logs|error}-{DDMMYYYY}-{HH.MM}.txt ───────────────
function pad(n) { return String(n).padStart(2, '0') }
const fmtDate = (d) => `${pad(d.getDate())}${pad(d.getMonth() + 1)}${d.getFullYear()}`
const fmtTime = (d) => `${pad(d.getHours())}.${pad(d.getMinutes())}`
const LOGS_DIR = './database/log/logs'
const ERR_DIR = './database/log/error'

// Error file = SATU per run bot → dibuat sekali pas START, isi LIVE terus.
const bootNow = new Date()
const ERR_FILE = `${ERR_DIR}/log-error-${fmtDate(bootNow)}-${fmtTime(bootNow)}.txt`
try {
  mkdirSync(LOGS_DIR, { recursive: true })
  mkdirSync(ERR_DIR, { recursive: true })
  if (!existsSync(ERR_FILE)) writeFileSync(ERR_FILE, '', 'utf-8')
} catch (err) {
  process.stderr.write(`⚠️ Gagal init folder log: ${err.message}\n`)
}

// ─── Buffer Log Sesi (log biasa — flush saat bot berhenti) ───────────────────
const sessionLogs = []
const origStdout = process.stdout.write.bind(process.stdout)
const origStderr = process.stderr.write.bind(process.stderr)

process.stdout.write = (chunk, ...args) => {
  sessionLogs.push(chunk.toString())
  return origStdout(chunk, ...args)
}
// stderr = level warn ke atas (console.warn/error, warning node, fatal handler)
process.stderr.write = (chunk, ...args) => {
  sessionLogs.push(chunk.toString())
  // nulis LIVE ke file error (selain buffer log biasa)
  try { appendFileSync(ERR_FILE, stripAnsi(chunk.toString()), 'utf-8') } catch {}
  return origStderr(chunk, ...args)
}

/**
 * Tandai teks yang dicetak via console.log (box error dll) biar ikut masuk
 * file error LIVE — dipakai helper error di file ini.
 */
export function markErrorLine(text) {
  try {
    const s = stripAnsi(String(text ?? ''))
    appendFileSync(ERR_FILE, s.endsWith('\n') ? s : s + '\n', 'utf-8')
  } catch {}
}

let logsFlushed = false
export function flushSessionLogs() {
  if (logsFlushed || !sessionLogs.length) return
  logsFlushed = true
  try {
    mkdirSync(LOGS_DIR, { recursive: true })
    const now = new Date()
    const filepath = `${LOGS_DIR}/log-logs-${fmtDate(now)}-${fmtTime(now)}.txt`
    writeFileSync(filepath, stripAnsi(sessionLogs.join('')), 'utf-8')
    origStdout(`\n📁 Session log berhasil disimpan ke ${filepath}\n`)
    origStdout(`📁 Error log (live)       : ${ERR_FILE}\n`)
  } catch (err) {
    origStderr(`\n⚠️ Gagal simpan session log: ${err.message}\n`)
  }
}

// Hook saat bot berhenti / di-kill
process.on('exit', flushSessionLogs)
process.on('SIGINT', () => { flushSessionLogs(); process.exit(0) })
process.on('SIGTERM', () => { flushSessionLogs(); process.exit(0) })
// unhandledRejection: log DOANG, jangan matiin proses (Node default = throw →
// proses exit → index.js "berhenti sendiri" padahal tinggal retry aja)
process.on('unhandledRejection', (err) => {
  logError('💥 Unhandled Rejection', err)
})
process.on('uncaughtException', (err) => {
  logError('💥 Uncaught Exception', err)
  flushSessionLogs()
  process.exit(1)
})

// ─── Boot / startup ──────────────────────────────────────────────────────────
export function logStart() {
  console.log(`🚀 Starting ${botName()}`)
}

export function logAutoJoinHeader() {
  console.log(`📡 Auto Join Saluran`)
}

export function logAutoJoinResult(saluran, ok, issue = '') {
  console.log(`   ${ok ? '✅' : '❌'} ${saluran} ${ok ? 'Success' : 'Failed'}${issue ? ` — ${issue}` : ''}`)
}

export function logOnline() {
  console.log(`\n--------------- 🟢 ${botName()} Online ---------------\n`)
  console.log(`📝 Logging Started\n`)
}

// ─── Plugin loader ───────────────────────────────────────────────────────────
export function logLoadingPlugins() {
  console.log(`\n-- Loading Plugin --`)
}

export function logCategoryLoaded(category, count) {
  console.log(`🗓️ ${category} Dengan ${count} Loaded`)
}

export function logPluginError(plugin, issue) {
  const line = `🚫 ${plugin} Error ${issue}`
  console.log(line)
  markErrorLine(line)
}

export function logPluginsDone(files, commands) {
  console.log(`\n📦 ${files} plugin loaded, ${commands} command terdaftar\n`)
}

// ─── Group fetching ──────────────────────────────────────────────────────────
export function logFetchingGroup() {
  console.log(`-- Fetching Group --`)
}

export function logGroupsFetched(total) {
  console.log(`✅ All Group Fetched Successfully${total != null ? ` (${total} grup)` : ''}`)
}

export function logGroupFetchError(namagrub, jid, issue) {
  const line = `🚫 Cannot Fetch ${namagrub || '(tanpa nama)'} jid: ${jid}. ${issue}`
  console.log(line)
  markErrorLine(line)
}

// ─── Message log (per pesan masuk) ───────────────────────────────────────────
const MESSAGE_TYPES = {
  conversation: 'Text Plain',
  extendedTextMessage: 'Text (Extended)',
  imageMessage: 'Image',
  videoMessage: 'Video',
  audioMessage: 'Audio',
  pttMessage: 'Voice Note (PTT)',
  documentMessage: 'Document',
  documentWithCaptionMessage: 'Document (Caption)',
  stickerMessage: 'Sticker',
  contactMessage: 'Contact',
  contactsArrayMessage: 'Contacts',
  locationMessage: 'Location',
  liveLocationMessage: 'Live Location',
  pollCreationMessage: 'Poll',
  pollCreationMessageV3: 'Poll',
  buttonsMessage: 'Buttons',
  buttonsResponseMessage: 'Button Response',
  listMessage: 'List',
  listResponseMessage: 'List Response',
  templateMessage: 'Template',
  interactiveMessage: 'Interactive',
  interactiveResponseMessage: 'Interactive Response',
  templateButtonReplyMessage: 'Button Response',
  reactionMessage: 'Reaction',
  orderMessage: 'Order',
  productMessage: 'Product',
  groupInviteMessage: 'Group Invite',
  protocolMessage: 'Protocol',
  viewOnceMessage: 'View Once',
  viewOnceMessageV2: 'View Once',
  ephemeralMessage: 'Ephemeral',
  richResponseMessage: 'Rich Response (AIRich)',
  senderKeyDistributionMessage: 'Sender Key'
}

export function detectMessageType(message) {
  if (!message || typeof message !== 'object') return 'Unknown'
  const inner = message.viewOnceMessage?.message ??
    message.viewOnceMessageV2?.message ??
    message.ephemeralMessage?.message ??
    message.documentWithCaptionMessage?.message ?? message
  const keys = Object.keys(inner).filter(k => k !== 'contextInfo' && k !== 'messageContextInfo')
  for (const k of keys) {
    if (MESSAGE_TYPES[k]) return MESSAGE_TYPES[k]
  }
  return keys[0] ? keys[0].replace(/Message$/, '') : 'Unknown'
}

export function detectMessageBody(message) {
  const inner = message?.viewOnceMessage?.message ??
    message?.viewOnceMessageV2?.message ??
    message?.ephemeralMessage?.message ?? message
  return inner?.conversation ??
    inner?.extendedTextMessage?.text ??
    inner?.imageMessage?.caption ??
    inner?.videoMessage?.caption ??
    inner?.documentMessage?.caption ??
    inner?.documentWithCaptionMessage?.message?.documentMessage?.caption ??
    inner?.documentMessage?.fileName ??
    inner?.buttonsResponseMessage?.selectedButtonId ??
    inner?.templateButtonReplyMessage?.selectedId ??
    inner?.listResponseMessage?.singleSelectReply?.selectedRowId ??
    ''
}

// Shared renderer kotak chat — dipakai logChat (chat biasa) & logCommand.
// Data IDENTIK (Bot/Name/Number/Lid/Group/Type/Message); beda di header + warna.
function renderChatBox(headerLabel, headerColor, { name, number, lid, groupName, messageType, body, command }) {
  const lines = []
  lines.push(`${headerColor(`╭────────❍〔 ${headerLabel} 〕❍────────────────╼`)}`)
  lines.push(`🤖 Bot: ${C.cyan(botSessionLabel())}`)
  if (command) lines.push(`${C.yellow('⌨️ Command:')} ${C.yellow(command)}`)
  if (name) lines.push(`👤 Name: ${name}`)
  lines.push(`📱 Number: ${number || '-'}`)
  lines.push(`🆔 Lid: ${lid || '-'}`)
  if (groupName) lines.push(`👥 Group: ${groupName || '-'}`)
  lines.push(`📦 Type: ${C.magenta(messageType || 'Unknown')}`)
  lines.push(`💬 Message:`)
  const text = (body ?? '').toString().trim()
  if (text) {
    lines.push(text.length > 500 ? text.slice(0, 500) + '…' : text)
  } else {
    lines.push(C.gray('(tidak ada teks)'))
  }
  return lines.join('\n') + '\n'
}

/** Log chat BIASA (non-command). Header cyan. */
export function logChat(data) {
  console.log(renderChatBox(data.chatType || 'Chat', C.cyan, data))
}

/** Log COMMAND (terpisah dari chat biasa). Header hijau + baris command. */
export function logCommand(data) {
  console.log(renderChatBox('Command', C.green, data))
}

// ─── System Message (notif abu-abu: join/leave/ubah grup/ephemeral) ──────────
// messageStubType (enum WebMessageInfo.StubType) — cuma yang relevan dipetakan.
// sisanya fallback 'STUB_<n>'.
export const STUB_TYPE = {
  20: 'Grup dibuat',
  21: 'Nama grup diubah',
  22: 'Ikon grup diubah',
  23: 'Tautan undangan diubah',
  24: 'Deskripsi grup diubah',
  25: 'Edit setelan grup',
  26: 'Mode pengumuman diubah',
  27: 'Menambahkan member',
  28: 'Mengeluarkan member',
  29: 'Member jadi admin',
  30: 'Admin dicabut',
  31: 'Diundang ke grup',
  32: 'Keluar dari grup',
  33: 'Member ganti nomor',
  72: 'Pesan menghilang disetel',
  130: 'Mode menghilang diubah',
  143: 'Pesan disimpan di chat',
  177: 'Pesan disematkan',
  196: 'Pesan dihasilkan AI'
}
// stubType yang = join/leave member (dipakai autoreact 👋)
export const JOIN_LEAVE_STUBS = new Set([27, 28, 32])

/** Log notif system (messageStubType). */
export function logSystemMessage({ groupName, number, lid, stubType, params }) {
  const label = STUB_TYPE[stubType] ?? `STUB_${stubType}`
  const lines = []
  lines.push(`${C.blue(`╭────────❍〔 System Message 〕❍────────────────╼`)}`)
  lines.push(`🤖 Bot: ${C.cyan(botSessionLabel())}`)
  if (groupName) lines.push(`👥 Group: ${groupName}`)
  lines.push(`📱 Number: ${number || '-'}`)
  if (lid) lines.push(`🆔 Lid: ${lid}`)
  lines.push(`📌 Type: ${C.blue(label)} ${C.gray(`(${stubType})`)}`)
  if (params?.length) lines.push(`🧩 Params: ${C.gray(params.join(', '))}`)
  console.log(lines.join('\n') + '\n')
}

// ─── Error log & formatting ──────────────────────────────────────────────────
export function formatErrorDetails(err) {
  if (!err) return 'Unknown error (null/undefined)'
  const parts = []

  // Bongkar AggregateError (ETIMEDOUT / dual-stack network timeout)
  if (err instanceof AggregateError && Array.isArray(err.errors) && err.errors.length) {
    const sub = err.errors.map(e => e?.message || e?.code || String(e)).join('; ')
    parts.push(`${err.name || 'AggregateError'}: [${sub}]`)
  } else if (err.message && err.message.trim() !== '') {
    parts.push(`${err.name ? err.name + ': ' : ''}${err.message}`)
  } else {
    parts.push(err.name || String(err))
  }

  if (err.code) parts.push(`Code: ${err.code}`)
  if (err.cause) parts.push(`Cause: ${err.cause?.message || String(err.cause)}`)

  if (err.stack) {
    const stackLines = err.stack.split('\n').slice(1, 4).map(l => l.trim()).filter(Boolean)
    if (stackLines.length) parts.push(...stackLines)
  }

  return parts.join('\n')
}

/**
 * Log retry otomatis — dipanggil withRetry() tiap kali operasi gagal
 * (ETIMEDOUT/ENETUNREACH/QUERYTIMEOUT/dll) dan mau dicoba ulang.
 * Format: 🔄 Auto Retry <kategori> x<times>
 */
export function logAutoRetry(label, times) {
  const line = `🔄 Auto Retry ${label} x${times}`
  console.log(line)
  markErrorLine(line)
}

/**
 * Frame error box baru — dipakai logError (terminal) & buildErrorReport (chat):
 *
 * An Error Occurred When Executing Command!!
 *
 * ╭┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈╼
 * ❖ 👤 User: user
 * ❖ 📦 Command: .menu
 * ├┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈╼
 * ❖ ⚠️ Error:
 * <detail error asli (kayak di terminal)>
 * ╰┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈╼
 */
export function formatErrorBox({ header = 'An Error Occurred!!', user, command, type, error, maxDetail } = {}) {
  const garis = '┈'.repeat(20)
  let detail = formatErrorDetails(error)
  if (maxDetail && detail.length > maxDetail) detail = detail.slice(0, maxDetail) + '\n…(dipotong)'
  const lines = [header, '', `╭${garis}╼`]
  if (user) lines.push(`❖ 👤 User: ${user}`)
  if (command) lines.push(`❖ 📦 Command: ${command}`)
  if (type) lines.push(`❖ 🏷️ Type: ${type}`)
  lines.push(`├${garis}╼`, '❖ ⚠️ Error:', detail, `╰${garis}╼`)
  return lines.join('\n')
}

export function logError(type, err) {
  const box = formatErrorBox({ header: 'An Error Occurred!!', type: type || 'Unknown', error: err }) + '\n'
  console.log(box)
  markErrorLine(box)
}

/** Warning non-fatal — frame box yang sama (header ⚠️), tetap masuk log error via hook stderr. */
export function logWarn(label, err) {
  const box = formatErrorBox({ header: '⚠️ Warning!!', type: label || 'Umum', error: err }) + '\n'
  console.warn(box)
}

/**
 * Format laporan error untuk dikirim langsung ke chat WhatsApp —
 * frame baru: "An Error Occurred When Executing Command!!" + ❖ User + ❖ Command.
 */
/**
 * Mode DEBUG (diatur `;;debug on|off`, disimpan di `ConfigBot.Settings.Debug`).
 *   ON  → error ditampilkan APA ADANYA (stack, kode, detail) buat ngecek.
 *   OFF → user cuma lihat pesan ramah 1-2 baris; detailnya tetap masuk log file.
 */
export function debugAktif() {
  try {
    return getConfig()?.ConfigBot?.Settings?.Debug === true
  } catch { return false }
}

/**
 * Terjemahan error teknis → kalimat manusia (dipakai saat debug OFF).
 * Ditambahkan terus kalau ada pola baru; yang penting user nggak lihat stack.
 */
/**
 * Ringkas PESAN error jadi 1 baris bersih: tanpa stack (`at file:///...`),
 * tanpa path panjang, maksimal 160 char. Dipakai buat baris kedua balasan.
 *
 * Owner 2026-12-14: "jgn ada yg at file..." — jadi SEMUA error (termasuk
 * terminal seperti ENOENT / spawn) ditampilin pesannya, cuma jejak file-nya
 * yang dibuang.
 */
export function ringkasError(err) {
    const mentah = String(err?.message ?? err ?? '').trim()
    if (!mentah) return ''

    // buang baris stack ("at ...", "at async ...", "    at file:///...")
    const tanpaStack = mentah
        .split('\n')
        .map((b) => b.trim())
        .filter((b) => b && !/^at\s+/i.test(b) && !/^at\s+async\s+/i.test(b))
        .join(' ')
        .trim()

    const baris = (tanpaStack || mentah.split('\n')[0].trim())
        .replace(/^Error:\s*/i, '')
        .replace(/^[A-Za-z]*Error:\s*/i, '')
        .replace(/\s+at\s+\S+.*$/i, '')
        .replace(/\/\S+\/\S+/g, (m) => m.split('/').filter(Boolean).pop() ?? m)  // path panjang → nama file
        .replace(/\s{2,}/g, ' ')
        .trim()

    return baris.slice(0, 160)
}

/** label status HTTP biar user tahu kodenya (owner 20 Des: "jelasin pake error singkat"). */
function labelStatus(status) {
    const peta = {
        400: '400 Bad Request', 401: '401 Unauthorized', 402: '402 Payment Required',
        403: '403 Forbidden', 404: '404 Not Found', 405: '405 Method Not Allowed',
        408: '408 Request Timeout', 409: '409 Conflict', 410: '410 Gone',
        413: '413 Payload Too Large', 415: '415 Unsupported Media Type',
        422: '422 Unprocessable Entity', 429: '429 Too Many Requests',
        500: '500 Internal Server Error', 502: '502 Bad Gateway',
        503: '503 Service Unavailable', 504: '504 Gateway Timeout'
    }
    return peta[status] || `${status}`
}

/** Kalimat pertama (bahasa manusia) per jenis error — SELALU sebut kode kalau ada. */
function kalimatUtama(err) {
    const raw = String(err?.message ?? (typeof err === 'string' ? err : '') ?? '')
    const teks = `${err?.code ?? ''} ${raw}`.toLowerCase()
    const status = Number(err?.response?.status || err?.status || 0)
    const kode = status ? labelStatus(status) : ''

    if (status === 401) return `Butuh Login/Akses (${kode}), Fitur Ini Perlu Kredensial Atau Akses Admin 🙏`
    if (status === 403) return `Akses Ditolak (${kode}), Biasanya Perlu Admin Atau Sedang Diblokir Server 🙏`
    if (status === 404) return `Data Tidak Ditemukan (${kode}), Link Atau Kontennya Sudah Tidak Ada 🙏`
    if (status === 410) return `Konten Sudah Dihapus (${kode}), Link Ini Sudah Kedaluwarsa 🙏`
    if (status === 429) return `Terlalu Banyak Permintaan (${kode}), Tunggu Sebentar Lalu Coba Lagi 🙏`
    if (status === 400 || status === 422) return `Permintaan Ditolak Server (${kode}), Cek Ulang Link Atau Formatnya 🙏`
    if (status === 413) return `File Kegedean (${kode}), Coba Yang Lebih Kecil 🙏`
    if (status >= 500) return `Server Tujuan Error (${kode}), Coba Lagi Nanti 🙏`

    if (/etimedout|econnaborted|timeout|timed out/.test(teks)) return 'Koneksi Terputus (Timeout), Mohon Ketik Ulang Command Atau Tunggu Jaringan Stabil 🙏'
    if (/altname|does not match certificate|self.signed|unable to verify the first certificate|err_tls/.test(teks)) return 'Sertifikat HTTPS Server Tidak Cocok (Server Tujuan Sedang Maintenance / Ganti Cert), Tunggu Sampai Server Normal 🙏'
    if (/enotfound|eai_again|getaddrinfo|dns/.test(teks)) return 'Server Tujuan Tidak Bisa Dihubungi (DNS), Coba Lagi Nanti 🙏'
    if (/econnreset|epipe|socket hang up|network|fetch failed/.test(teks)) return 'Koneksi Terputus Di Tengah Jalan, Aman Buat Diulang 🙏'
    if (/enoent/.test(teks)) return 'Ada File Yang Hilang Di Server, Laporin Ke Owner 🙏'
    if (/eacces|eperm/.test(teks)) return 'Bot Tidak Punya Izin Buka File Itu, Laporin Ke Owner 🙏'
    if (/admin/.test(teks)) return 'Butuh Akses Admin Grup Buat Command Ini 🙏'
    if (/kosong|empty|tidak ada|gagal unduh|download/.test(teks)) return 'Datanya Gagal Diambil, Coba Kirim Ulang Atau Pakai Link Lain 🙏'
    return 'Terjadi Kesalahan Saat Menjalankan Command, Coba Lagi Nanti 🙏'
}

/** Baris kedua kalau error-nya KOSONG (nggak ada pesan sama sekali). */
function penjelasanCadangan(err, label, prefix) {
    const teks = String(err?.code || err?.message || '').toLowerCase()
    const nama = String(label ?? '').trim()
    const awalan = nama ? `\`${nama}\`` : 'command'
    const status = Number(err?.response?.status || err?.status || 0)

    if (status) return `server membalas ${labelStatus(status)}, detailnya cuma muncul kalau \`${prefix}debug on\``
    if (/etimedout|econnaborted|timeout|timed out/.test(teks)) return 'server tujuan tidak jawab sampai batas waktu, cek koneksi bot terus coba lagi'
    if (/altname|does not match certificate|self.signed|unable to verify the first certificate|err_tls/.test(teks)) return 'sertifikat HTTPS servernya tidak cocok, biasanya servernya sedang maintenance atau ganti cert'
    if (/enotfound|eai_again|getaddrinfo|dns/.test(teks)) return 'alamat servernya tidak kebaca (DNS), biasanya sementara'
    if (/econnreset|epipe|socket hang up|network|fetch failed/.test(teks)) return 'sambungannya diputus di tengah jalan, aman buat diulang'
    if (/enoent/.test(teks)) return `file yang dibutuhin ${awalan} tidak ketemu di folder bot`
    if (/eacces|eperm/.test(teks)) return `bot tidak punya izin buka file buat ${awalan}`
    return `${awalan} gagal tanpa pesan dari sistem · ketik \`${prefix}debug on\` terus ulangi buat lihat detailnya`
}

export function pesanRamah(err, label = '', prefix = '.') {
    // SEMUA error: kalimat manusia + PESAN ASLINYA (tanpa stack/path panjang)
    return `${kalimatUtama(err)}\n${ringkasError(err) || penjelasanCadangan(err, label, prefix)}`
}

/** Balasan error: detail penuh kalau debug ON, kalimat singkat kalau OFF. */
export function balasError(msg, label, err) {
  if (debugAktif()) return buildErrorReport(msg, label, err)
  return pesanRamah(err, label, msg?.prefix || '.')
}

export function buildErrorReport(msg, commandName, err) {
  const userName = msg?.pushName || msg?.senderNumber || msg?.senderBare || '-'
  const cmdText = `${msg?.prefix || '.'}${commandName || msg?.command || ''}${msg?.args?.length ? ' ' + msg.args.join(' ') : ''}`
  return formatErrorBox({
    header: 'An Error Occurred When Executing Command!!',
    user: userName,
    command: cmdText,
    error: err,
    maxDetail: 1000
  })
}
