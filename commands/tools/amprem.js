import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api-cloud.my.id/premium/amprem'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function rapikanHasil(result) {
    if (result == null) return '(kosong)'
    if (typeof result === 'string') return result
    if (typeof result === 'number' || typeof result === 'boolean') return String(result)
    const pesan = result.message || result.msg || result.error_message
    const sisa = {}
    for (const [k, v] of Object.entries(result)) {
        if (['message', 'msg', 'error_message'].includes(k)) continue
        if (v == null || v === '') continue
        sisa[k] = v
    }
    const detail = Object.keys(sisa).length ? JSON.stringify(sisa, null, 2).slice(0, 1200) : ''
    if (pesan && detail) return `${pesan}\n\n${detail}`
    if (pesan) return String(pesan)
    return detail || JSON.stringify(result, null, 2).slice(0, 1200)
}

async function panggilApi(params) {
    const res = await axios.get(API, {
        params: { ...params, apikey: API_KEY },
        timeout: 60000,
        headers: { Accept: 'application/json' },
        validateStatus: () => true
    })
    const d = res.data
    if (res.status !== 200 || d?.status === false || d?.error) {
        throw new Error(String(d?.error || d?.message || `server balas HTTP ${res.status}`))
    }
    return d?.result ?? d?.data ?? d
}

async function run(msg, helper) {
    const args = (msg.args ?? []).map((a) => String(a ?? '').trim()).filter(Boolean)
    const sub = String(args[0] ?? '').toLowerCase().replace(/^[-–—]+/, '')
    const help = `⌘ 𝕒𝕞𝕡𝕣𝕖𝕞\n\n❓ <prefix>amprem -send <email>\n❓ <prefix>amprem -verify <email> <link>\n📌 Contoh:\n• <prefix>amprem -send nama@mail.com\n• <prefix>amprem -verify nama@mail.com https://...`

    if (!args.length || !['send', 'verify'].includes(sub)) {
        await msg.react('❓').catch(() => {})
        return msg.reply(help)
    }

    const email = String(args[1] ?? '').trim()
    if (!RE_EMAIL.test(email)) {
        await msg.react('❓').catch(() => {})
        return msg.reply(`⚠️ Email tidak valid.\n\n${help}`)
    }

    let params
    if (sub === 'send') {
        params = { action: 'send', email }
    } else {
        const link = args.slice(2).join(' ').trim()
        if (!link) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`⚠️ Link magic wajib diisi.\n\n${help}`)
        }
        if (!/^https?:\/\//i.test(link)) {
            await msg.react('❓').catch(() => {})
            return msg.reply('⚠️ Link harus berupa URL http/https yang kamu terima di email.')
        }
        params = { action: 'verify', email, link }
    }

    await msg.react('⏳').catch(() => {})
    try {
        const hasil = await panggilApi(params)
        await msg.react('✅').catch(() => {})
        const judul = sub === 'send' ? '📧 *AmpRem Send*' : '✅ *AmpRem Verify*'
        return msg.reply(`${judul}\n📮 Email: ${email}\n\n${rapikanHasil(hasil)}`)
    } catch (err) {
        if (debugAktif()) logError('amprem', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'amprem', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['amprem'],
        Alias: [],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕒𝕞𝕡𝕣𝕖𝕞',
            '',
            '❓ <prefix>amprem -send <email>',
            '❓ <prefix>amprem -verify <email> <link>'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
