
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { findByLid, findByNumber } from '../../lib/handler/lid-cache.js'
import { getGroupParticipants, getGroup } from '../../lib/handler/groupfetch.js'

const WALLETS = ['DANA', 'GoPay', 'OVO', 'ShopeePay', 'LinkAja']
const rand = (arr) => arr[Math.floor(Math.random() * arr.length)]

function randRefId() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    let s = ''
    for (let i = 0; i < 10; i++) s += chars[Math.floor(Math.random() * chars.length)]
    return s
}

const cleanNum = (v) => String(v ?? '').replace(/\D/g, '')
const fmtPn = (pn) => pn ? `+${pn.slice(0, 2)} ${pn.slice(2)}` : ''

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const all = await withRetry(() => getGroupParticipants(msg.client, msg.from), {
            delayMs: 1200, label: 'listadmin metadata'
        })
        const parts = all.filter(p => p.isAdmin || p.isSuperAdmin)
        if (!parts.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Tidak Ada admin terdeteksi')
        }

        const admins = []
        const seen = new Set()
        for (const p of parts) {
            const lid = String(p.jid ?? p.lid ?? '').replace(/@lid$/, '')
            const pn = cleanNum(p.phoneNumber) || (lid ? cleanNum(findByLid(lid)?.number) : '')
            if (!pn) continue
            if (seen.has(pn)) continue
            seen.add(pn)
            const cache = (lid && findByLid(lid)) || findByNumber(pn)
            const name = (cache?.name || p.displayName || '').trim() || 'Tanpa Nama'
            admins.push({ pn, name })
        }
        if (!admins.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Tidak Ada nomor admin yang bisa diambil')
        }

        const params = {
            currency: 'IDR',
            payment_type: 'upr',
            total_amount: { value: 0, offset: 100 },
            reference_id: randRefId(),
            type: 'physical-goods',
            order: { status: 'pending', order_type: 'PAYMENT_REQUEST' },
            payment_settings: admins.map(a => ({
                type: 'payment_account',
                payment_account: {
                    account_type: 'digital_wallet',
                    identifier_type: 'phone_number',
                    identifier_value: fmtPn(a.pn),
                    institution_name: rand(WALLETS),
                    beneficiary_name: a.name
                }
            }))
        }

        await msg.client.message.send(msg.from, {
            interactiveMessage: {
                body: { text: `👥 Admins ${getGroup(msg.from)?.Subject ? '' + getGroup(msg.from).Subject : ''}\nTotal: ${admins.length} Admin` },
                footer: { text: admins.map((a, i) => `${i + 1}. ${a.name} — ${fmtPn(a.pn)}`).join('\n') },
                nativeFlowMessage: {
                    messageVersion: 1,
                    buttons: [
                        { name: 'review_and_pay', buttonParamsJson: JSON.stringify(params) }
                    ]
                }
            }
        }, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('listadmin', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'listadmin', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['listadmin'],
        Alias: ['admins', 'adminlist'],
        Category: ['group'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 listadmin',
            '',
            '\u2753 Gunakan ;;listadmin Untuk Menampilkan Daftar Admin Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
