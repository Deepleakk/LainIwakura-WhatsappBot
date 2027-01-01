import Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { proto } from 'zapo-js'
import { RichForward } from '../../lib/function/richforward.js'
import { getConfig, getConfigPath } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { commands as cmdRegistry } from '../../lib/handler/commandLoader.js'
import { cariStatusDariQuote } from '../../lib/handler/lastchat.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

function resolveDbPath() {
    const cfgPath = getConfigPath() || ''
    const sid = getConfig()?.ConfigBot?.Bot?.sessionId
    if (cfgPath.includes('/jadibot/') && sid) {
        const jdb = join(__dirname, `../../jadibot/${sid}/state.sqlite`)
        if (existsSync(jdb)) return jdb
    }
    return join(__dirname, '../../.auth/state.sqlite')
}

function fetchRecord(id, threadJid) {
    let db = null
    try {
        db = new Database(resolveDbPath(), { readonly: true })
        const row = db.prepare(
            'SELECT message_id, thread_jid, sender_jid, from_me, timestamp_ms, message_bytes FROM mailbox_messages WHERE message_id = ? LIMIT 1'
        ).get(id)
        if (!row) return null
        return row
    } catch {
        return null
    } finally {
        try { db?.close() } catch {}
    }
}

function cobaDecodeJsonBuffer(buf) {
    if (!buf?.length || buf.length > 65536) return null
    const pertama = buf[0]
    if (pertama !== 0x7b && pertama !== 0x5b) return null
    try {
        const teks = buf.toString('utf8')
        const parsed = JSON.parse(teks)
        if (parsed && typeof parsed === 'object') return parsed
    } catch {}
    return null
}

export function toJs(v, indent = 0, keyName = '') {
    if (v === null || v === undefined) return String(v)
    if (typeof v === 'string') return JSON.stringify(v)
    if (typeof v === 'number' || typeof v === 'boolean') return String(v)
    if (typeof v === 'bigint') return `BigInt(${JSON.stringify(v.toString())})`
    if (v instanceof Uint8Array) {
        const buf = Buffer.from(v)
        const jsonDalam = cobaDecodeJsonBuffer(buf)
        if (jsonDalam) {
            return `Buffer.from(JSON.stringify(${toJs(jsonDalam, indent, keyName)}))`
        }
        return `Buffer.from(${JSON.stringify(buf.toString('base64'))}, "base64")`
    }
    if (typeof v === 'object' && 'low' in v && 'high' in v && 'unsigned' in v && Object.keys(v).length <= 3) {
        const n = v.high * 0x100000000 + (v.low >>> 0)
        if (Number.isSafeInteger(n)) return String(n)
        return `{ low: ${v.low}, high: ${v.high}, unsigned: ${!!v.unsigned} }`
    }
    const pad = '  '.repeat(indent + 1)
    const close = '  '.repeat(indent)
    if (Array.isArray(v)) {
        if (!v.length) return '[]'
        return '[\n' + v.map(x => pad + toJs(x, indent + 1)).join(',\n') + '\n' + close + ']'
    }
    if (typeof v === 'object') {
        const keys = Object.keys(v)
        if (!keys.length) return '{}'
        return '{\n' + keys.map(k => {
            const key = /^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)
            return `${pad}${key}: ${toJs(v[k], indent + 1, k)}`
        }).join(',\n') + '\n' + close + '}'
    }
    return String(v)
}

const CONTENT_KEYS = new Set(['conversation', 'messageHistoryBundle', 'messageHistoryNotice', 'callLogMessage'])
function contentTypeOf(msg) {
    if (!msg) return null
    const key = Object.keys(msg).find(k =>
        CONTENT_KEYS.has(k) || (k.includes('Message') && k !== 'senderKeyDistributionMessage')
    )
    return key && msg[key] != null && msg[key] !== undefined ? key : null
}

const LANG_BY_EXT = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', py: 'python',
    json: 'json', md: 'markdown', html: 'html', css: 'css', sh: 'bash', bash: 'bash',
    yml: 'yaml', yaml: 'yaml', txt: 'text', log: 'text', xml: 'xml', java: 'java',
    c: 'c', cpp: 'cpp', go: 'go', rs: 'rust', sql: 'sql', ini: 'ini'
}

function codeFromQuoted(quoted) {
    const inner = quoted?.message ?? quoted?.rawMessage
    const rich = inner?.botForwardedMessage?.message?.richResponseMessage
    if (rich) {
        const sub = (rich.submessages ?? []).find((x) => x.messageType === 5 && x.codeMetadata?.codeBlocks?.length)
        if (sub) return sub.codeMetadata.codeBlocks.map((b) => b.codeContent ?? '').join('')
        try {
            const u = JSON.parse(Buffer.from(rich.unifiedResponse?.data ?? '', 'base64').toString())
            const prim = u.sections?.map((sec) => sec.view_model?.primitive).find((x) => x && /Code/.test(x.__typename ?? ''))
            if (Array.isArray(prim?.code_blocks)) return prim.code_blocks.map((b) => b.content ?? '').join('')
            if (typeof prim?.text === 'string') return prim.text
        } catch {}
    }
    const text = quoted?.text || ''
    const m = text.match(/```[a-zA-Z]*\n([\s\S]*?)\n```/)
    if (m) return m[1]
    const idx = text.indexOf('client.message.send(')
    if (idx !== -1) return text.slice(idx)
    return null
}

function targetPrivate(msg) {
    const pn = String(msg.senderNumber ?? '').replace(/[^0-9]/g, '')
    if (pn) return `${pn}@s.whatsapp.net`
    const creds = msg.client?.auth?.credentials
    return String(creds?.meJid ?? creds?.meLid ?? '')
}

function cariRecord(id, msg) {
    if (!id) return null
    const kandidat = [msg.from, msg.quoted?.key?.remoteJid, msg.quoted?.remoteJid, 'status@broadcast'].filter(Boolean)
    for (const t of new Set(kandidat)) {
        try {
            const r = fetchRecord(id, t)
            if (r?.message_bytes?.length) return r
        } catch {}
    }

    try {
        const ctx = msg.message?.extendedTextMessage?.contextInfo
            ?? msg.message?.imageMessage?.contextInfo
            ?? msg.message?.videoMessage?.contextInfo
            ?? {}
        const adalahStatus = /status@broadcast/i.test(String(msg.from ?? ''))
            || /status@broadcast/i.test(String(ctx.remoteJid ?? ''))
        const q = msg.quoted?.rawMessage ?? msg.quoted?.message
        if (adalahStatus && q) {
            const r = cariStatusDariQuote(q, {
                participant: ctx.participant ?? msg.quoted?.sender ?? '',
                waktu: Number(msg.timestamp) || Date.now(),
                maksUmurJam: 24 * 14
            })
            if (r?.message_bytes?.length) return r
        }
    } catch {}

    return null
}

function parseFlags(args = []) {
    const tokens = args
        .join(' ')
        .split(/[\s:]+/)
        .map((x) => x.replace(/^-+/, '').trim().toLowerCase())
        .filter(Boolean)
    const flags = new Set(tokens)
    return {
        isPrivate: flags.has('private') || flags.has('dm'),
        isSend: flags.has('send') || flags.has('kirim'),
        isDocs: flags.has('docs') || flags.has('doc') || flags.has('txt'),
        isQuote: flags.has('quote'),
        isEdit: flags.has('edit'),
        isCat: flags.has('cat'),
        isRun: flags.has('run')
    }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const f = parseFlags(msg.args ?? [])
        const dmJid = f.isPrivate ? targetPrivate(msg) : ''
        if (f.isPrivate && !dmJid) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Nomor Tujuan Private Tidak Terbaca')
        }
        const tujuan = f.isPrivate ? dmJid : msg.from

        if (f.isQuote) {
            const recDibalas = cariRecord(msg.quoted?.id, msg)
            let pesanDibalas = msg.quoted?.message ?? msg.quoted?.rawMessage ?? {}
            if (recDibalas?.message_bytes?.length) {
                try { pesanDibalas = proto.Message.decode(recDibalas.message_bytes) } catch {}
            }

            let kunci = null
            let ctx = null
            for (const k of Object.keys(pesanDibalas)) {
                if (pesanDibalas[k]?.contextInfo?.quotedMessage) { kunci = k; ctx = pesanDibalas[k].contextInfo; break }
            }
            const nested = ctx?.quotedMessage ?? null
            if (!nested) {
                await msg.react('❌').catch(() => {})
                return msg.reply(
                    `Tidak Ada Quote Di Pesan Yang Di-Reply\n` +
                    `reply pesan yang isinya quote orang, terus \`${msg.prefix}crm quote\``
                )
            }

            const idNested = ctx?.stanzaId
                || pesanDibalas?.[kunci]?.contextInfo?.stanzaId
                || ''

            msg.quoted = {
                ...(msg.quoted ?? {}),
                id: idNested || msg.quoted?.id,
                rawMessage: nested
            }
        }

        if (f.isCat) {
            if (!msg.quoted) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`reply file dokumennya · \`${msg.prefix}crm cat\``)
            }
            const doc = msg.quoted.message?.documentMessage ?? msg.quoted.rawMessage?.documentMessage
            if (!doc) {
                await msg.react('❌').catch(() => {})
                return msg.reply('yang di-reply bukan file dokumen · reply file teks dulu')
            }
            let buf = await msg.quoted.download()
            if (!buf?.length) {
                await msg.react('❌').catch(() => {})
                return msg.reply('file kosong / gagal diunduh')
            }
            buf = Buffer.from(buf)
            if (buf.includes(0)) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`file binary, bukan teks · ${doc.fileName ?? ''}`)
            }
            const text = buf.toString('utf8')
            const name = doc.fileName || 'file.txt'
            const ext = (name.split('.').pop() ?? '').toLowerCase()
            const rich = new RichForward(msg.client)
            rich.addText([
                '📄 *CRM — cat dokumen*',
                `nama: ${name}`,
                `${buf.length} byte — ${text.split('\n').length} baris`
            ].join('\n'))
            rich.addCode(LANG_BY_EXT[ext] ?? ext ?? 'text', text)
            await rich.send(tujuan, f.isPrivate ? {} : { quote: msg.quoted })
            await msg.react('✅').catch(() => {})
            return
        }

        if (f.isRun) {
            if (!msg.quoted) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`Reply pesan rich / codeblock nya dulu:\n${msg.prefix}crm run`)
            }
            const code = codeFromQuoted(msg.quoted)
            if (!code) {
                await msg.react('❌').catch(() => {})
                return msg.reply('Tidak Ada Codeblock Di Pesan Yang Di-Reply')
            }
            const evalCmd = cmdRegistry.get('eval')
            if (!evalCmd) {
                await msg.react('❌').catch(() => {})
                return msg.reply('Command eval tidak ter-load.')
            }
            const trimmed = code.trimStart()
            const isStatement = /^(return|if|for|while|switch|try|const|let|var|function|class|import|async|\/\/|\/\*)/.test(trimmed)
            const runnable = isStatement ? code : `return ${code}`
            await evalCmd.run({ ...msg, body: `${msg.prefix}eval ${runnable}` })
            return
        }

        if (!msg.quoted) {
            await msg.react('❌').catch(() => {})
            return msg.reply(
                `Balas (reply) pesan target:\n` +
                `${msg.prefix}crm — kode JS-nya\n` +
                `${msg.prefix}crm -send — relay langsung\n` +
                `${msg.prefix}crm -docs — kirim hasil sebagai file .txt\n` +
                `${msg.prefix}crm -edit — relay pesan sebelum diedit\n` +
                `${msg.prefix}crm -quote — ambil pesan yang di-quote\n` +
                `${msg.prefix}crm -cat — baca file dokumen\n` +
                `${msg.prefix}crm -run — jalankan codeblock\n\n` +
                `🔒 Chainable: mis. \`${msg.prefix}crm -private:docs\` atau \`${msg.prefix}crm -send:private\``
            )
        }

        let row = f.isEdit ? (globalThis.__editHistory?.get(msg.quoted.id) ?? null) : null
        if (!row) row = cariRecord(msg.quoted.id, msg)

        let decoded
        let source
        if (row?.message_bytes?.length) {
            decoded = proto.Message.decode(row.message_bytes)
            source = f.isEdit && globalThis.__editHistory?.has(msg.quoted.id) ? 'riwayat sebelum edit' : 'database'
        } else if (msg.quoted.rawMessage) {
            decoded = msg.quoted.rawMessage
            source = 'quoted event (ga ada di db)'
        } else {
            await msg.react('❌').catch(() => {})
            return msg.reply('Data pesan tidak ditemukan di database dan quotedMessage-nya kosong.')
        }

        if (f.isEdit && decoded?.protocolMessage?.editedMessage) {
            decoded = decoded.protocolMessage.editedMessage
        } else if (f.isEdit && decoded?.editedMessage?.message) {
            decoded = decoded.editedMessage.message
        }

        const contentType = contentTypeOf(decoded)

        if (f.isSend) {
            if (!contentType) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`❌ Payload kosong setelah decode — tidak ada yang bisa dikirim. Pakai ${msg.prefix}crm untuk melihat kodenya.`)
            }
            await msg.client.message.send(tujuan, decoded)
            await msg.react('✅').catch(() => {})
            return
        }

        const code = `client.message.send(${JSON.stringify(msg.from)}, ${toJs(decoded)})`

        const headerLines = [
            '📡 *CRM — kode mentah pesan*',
            `tipe: ${contentType ?? '⚠️ KOSONG (proto lebih baru dari lib / tipe response)'}`,
            `sumber: ${source}`,
            `${row ? `bytes: ${row.message_bytes.length} — waktu: ${new Date(row.timestamp_ms).toISOString().replace('T', ' ').slice(0, 19)} UTC` : `kode: ${code.length} char`}`,
            `id: ${row?.message_id ?? msg.quoted.id}`
        ]
        if (f.isPrivate) headerLines.push(`🔒 dikirim private → ${dmJid.split('@')[0]}`)
        const header = headerLines.join('\n')

        if (f.isDocs) {
            const dariCode = codeFromQuoted(msg.quoted)
            const isiDok = dariCode ? String(dariCode).trim() : `${header}\n\n${code}`
            const buf = Buffer.from(isiDok + '\n', 'utf8')
            const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
            const nama = `crm-${stamp}.txt`
            const caption = [
                '📄 *CRM — docs*',
                `file: ${nama}`,
                `${buf.length} byte — ${isiDok.split('\n').length} baris`,
                `sumber: ${dariCode ? 'codeblock' : source}`
            ].join('\n')
            await msg.client.message.send(tujuan, {
                type: 'document',
                media: buf,
                mimetype: 'text/plain',
                fileName: nama,
                caption
            }, f.isPrivate ? {} : msg.opsiReply())
            await msg.react('✅').catch(() => {})
            return
        }

        const rich = new RichForward(msg.client)
        rich.addText(header)
        rich.addCode('javascript', code)
        if (f.isPrivate) {
            await rich.send(dmJid)
        } else {
            await rich.send(msg.from, { quote: msg.quoted })
        }
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('crm', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'crm', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['crm'],
        Alias: ['relaymsg'],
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
            '\u2318 crm',
            '',
            '❓ Melihat Struktur Proto & Relay',
            '📌 Contoh: <prefix>crm (Reply Pesan)'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
