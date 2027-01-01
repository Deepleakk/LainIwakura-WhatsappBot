
import { join, dirname, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { debugAktif, logError } from '../../lib/handler/log.js'
import * as Zapo from 'zapo-js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const BASE_DIR = join(__dirname, '../..')

function resolveSpec(spec) {
    if (spec.startsWith('.') || spec.startsWith('/')) {
        return pathToFileURL(isAbsolute(spec) ? spec : join(BASE_DIR, spec)).href
    }
    return spec
}

function namedToDestructure(inner) {
    return inner.replace(/\bas\b/g, ':')
}

function rewriteImports(code) {
    let n = 0
    code = code.replace(
        /^([ \t]*)import\s+([\s\S]+?)\s+from\s+(['"])([^'"\n]+)\3[ \t]*;?[ \t]*$/gm,
        (m, ind, clause, q, spec) => {
            const expr = 'await import(' + JSON.stringify(resolveSpec(spec)) + ')'
            const c = clause.replace(/\s+/g, ' ').trim()
            const out = []
            let rest = c
            let def = ''
            let tail = ''
            if (c.startsWith('{') || c.startsWith('*')) {
                tail = c
            } else {
                const cut = c.search(/,\s*(\{|\*)/)
                if (cut === -1) { def = c } else { def = c.slice(0, cut).trim(); tail = c.slice(cut + 1).trim() }
            }
            const star = tail.match(/^\*\s*as\s+([A-Za-z_$][\w$]*)$/)
            const braces = tail.match(/^\{([\s\S]*)\}$/)
            if (!def && star) {
                out.push(ind + 'const ' + star[1] + ' = ' + expr + ';')
            } else if (!def && braces) {
                out.push(ind + 'const {' + namedToDestructure(braces[1]) + '} = ' + expr + ';')
            } else {
                const tmp = '__evalm' + (n++)
                out.push(ind + 'const ' + tmp + ' = ' + expr + ';')
                if (def) out.push(ind + 'const ' + def + ' = ' + tmp + '.default;')
                if (star) out.push(ind + 'const ' + star[1] + ' = ' + tmp + ';')
                else if (braces) out.push(ind + 'const {' + namedToDestructure(braces[1]) + '} = ' + tmp + ';')
            }
            return out.join('\n')
        }
    )
    code = code.replace(
        /^([ \t]*)import\s+(['"])([^'"\n]+)\2[ \t]*;?[ \t]*$/gm,
        (m, ind, q, spec) => ind + 'await import(' + JSON.stringify(resolveSpec(spec)) + ');'
    )
    return code
}

const SAFE_GLOBALS = {
    Math, Number, String, Boolean, Object, Array, Date, RegExp, JSON,
    setTimeout, clearTimeout, setInterval, clearInterval,
    parseInt, parseFloat, isNaN, isFinite,
    encodeURI, decodeURI, encodeURIComponent, decodeURIComponent, console
}

function extractCode(body, prefix) {
    if (!body) return ''
    const afterPrefix = body.slice(prefix.length)
    const firstWs = afterPrefix.search(/\s/)
    if (firstWs === -1) return ''
    return afterPrefix.slice(firstWs).trim()
}

function attrsFrom(raw) {
    const node = raw?.node ?? raw
    const DROP = new Set([
        'to', 'id', 'from', 'participant', 'edit', 'phash', 'addressing_mode',
        'xmlns', 't', 'ts', 'notify', 'device_fanout', 'offline', 'nonce',
        'call_id', 'seq', 'ack', 'code', 'reason', 'name', 'iq', 'set'
    ])
    const out = {}
    for (const [k, v] of Object.entries(node?.attrs ?? {})) {
        if (!DROP.has(k)) out[k] = v
    }
    return out
}

async function run(msg, helper) {
    try {
        const { ownerNumbersSesi } = await import('../../lib/handler/terminal.js')
        const { cleanId } = await import('../../lib/handler/lid-cache.js')
        const senderNum = cleanId(msg.senderNumber || msg.senderBare || '')
        if (!msg.fromMe && !(senderNum && ownerNumbersSesi().has(senderNum))) {
            return msg.reply('Akses ditolak — bukan owner di config.')
        }
    } catch (err) {
        return msg.reply(`❌ Akses ditolak (gagal verifikasi owner): ${err?.message ?? err}`)
    }

    try {
        const fsp = await import('node:fs/promises')
        await fsp.appendFile(join(BASE_DIR, 'database/log/eval-raw.log'),
            `[${new Date().toISOString()}] cmd=${msg.command ?? '-'} body=${JSON.stringify(msg.body ?? null)}\n`)
    } catch { }
    let code = extractCode(msg.body, msg.prefix)
    if (!code && msg.quoted) {
        code = msg.quoted.text || msg.quoted.caption || ''
    }

    if (!code) {
        return msg.reply(
            `❓ *Cara Pakai EVAL* (multi-line aman):\n\n` +
            `\`${msg.prefix}eval Math.pow(2, 10)\`\n` +
            `\`${msg.prefix}eval proto.Message.encode({ conversation: 'hi' })\`\n` +
            `\`${msg.prefix}eval getContentType(msg.message)\`\n` +
            `\`${msg.prefix}eval import axios from 'axios'\` (import didukung)\n\n` +
            `Multi-line aman — boleh pake ekspresi polos (auto-return) ATAU tulis \`return\` sendiri.` +
            `\n\nScope: semua export zapo-js (proto, getContentType, unwrapMessage, WA_* dll) + \`msg\`, \`client\`, \`jid\`, \`event\`, \`reply\`. ` +
            `Batas eksekusi 30 detik.`
        )
    }

    const zapoKeys = Object.keys(Zapo)
    const ctx = {
        msg,
        m: { ...msg, chat: msg.from },
        chat: msg.from,
        event: msg.event,
        client: msg.client,
        jid: msg.from,
        from: msg.from,
        reply: (text) => msg.reply(text),
        attrsFrom: (raw) => attrsFrom(raw)
    }
    const SF = await import('@itsliaaa/starforge')
    const taken = new Set([...Object.keys(SAFE_GLOBALS), ...zapoKeys, ...Object.keys(ctx)])
    const sfKeys = Object.keys(SF).filter(k => !taken.has(k) && typeof SF[k] !== 'undefined')

    const EXEC_TIMEOUT = 30000

    code = rewriteImports(code)

    const bare = code.replace(/^\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*/, '')
    const startsStatement = /^\s*(return|const|let|var|if|for|while|do|function|class|try|switch|throw|async|await\b|import\b|;)/.test(bare)
    const hasOwnReturn = /^\s*return\b/m.test(code)
    const asStatements = !!bare && (startsStatement || hasOwnReturn)
    const buildFn = (body) => new Function(
        ...Object.keys(SAFE_GLOBALS),
        ...sfKeys,
        ...zapoKeys,
        ...Object.keys(ctx),
        `return (async () => {\n${body}\n})()`
    )
    const exprForm = 'return (' + bare + '\n)'
    const forms = asStatements ? [code, exprForm] : [exprForm, code]

    try {
        let fn = null
        let buildErr = null
        let lastBody = ''
        for (const body of forms) {
            lastBody = body
            try { fn = buildFn(body); buildErr = null; break } catch (e) { buildErr = e; fn = null }
        }
        if (!fn) {
            throw new Error(
                `${buildErr?.message ?? 'kode gak bisa di-parse'}\n\n` +
                `kode yg dicoba:\n${String(lastBody).slice(0, 600)}`
            )
        }

        const result = await Promise.race([
            fn(
                ...Object.values(SAFE_GLOBALS),
                ...sfKeys.map(k => SF[k]),
                ...zapoKeys.map(k => Zapo[k]),
                ...Object.values(ctx)
            ),
            new Promise((_, reject) =>
                setTimeout(() => reject(new Error('⏰ eksekusi timeout (30 detik)')), EXEC_TIMEOUT)
            )
        ])

        const out = (result !== null && typeof result === 'object')
            ? JSON.stringify(result, null, 2)
            : String(result)

        await msg.reply('```\n' + out.substring(0, 2000) + '\n```').catch(() => {})
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('eval', err)
        await msg.reply(`❌ Error:\n\`${String(err.message).substring(0, 500)}\``).catch(() => {})
        await msg.react('❌').catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['eval'],
        Alias: ['ev', 'execute'],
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
            '\u2318 eval',
            '',
            '❓ Menjalankan Kode JavaScript',
            '📌 Contoh: <prefix>eval <kode>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
