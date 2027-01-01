import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api-cloud.my.id/premium/spamotp'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

function normalNomor(input) {
    let d = String(input ?? '').replace(/\D/g, '')
    if (d.startsWith('0')) d = '62' + d.slice(1)
    else if (d.startsWith('8')) d = '62' + d
    return d
}

function rapikanHasil(result) {
    if (result == null) return '-'
    if (typeof result === 'string') return result
    if (typeof result === 'number' || typeof result === 'boolean') return String(result)
    try {
        return JSON.stringify(result, null, 2).slice(0, 1500)
    } catch {
        return String(result)
    }
}

async function run(msg, helper) {
    const nomor = normalNomor(msg.args?.[0] ?? msg.args?.join(' '))
    if (!/^62\d{8,13}$/.test(nomor)) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }
    await msg.react('⏳').catch(() => {})
    try {
        const res = await axios.get(API, {
            params: { nomor, apikey: API_KEY },
            timeout: 60000,
            validateStatus: () => true
        })
        const d = res.data
        if (res.status !== 200 || d?.status === false || d?.error) {
            throw new Error(String(d?.error || d?.message || `server balas HTTP ${res.status}`))
        }
        const hasil = d?.result ?? d?.data ?? d
        await msg.react('✅').catch(() => {})
        return msg.reply(`✅ OTP untuk ${nomor}\n\n${rapikanHasil(hasil)}`)
    } catch (err) {
        if (debugAktif()) logError('otp', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'otp', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['otp'],
        Alias: ['getotp', 'otpget'],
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
            '⌘ 𝕠𝕥𝕡',
            '',
            '❓ Gunakan <prefix>otp <nomor> Untuk Mendapatkan OTP',
            '📌 Contoh: <prefix>otp 08123456789'
        ],
        proses: ['⏳ Sedang Memproses OTP, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
