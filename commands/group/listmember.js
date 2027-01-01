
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
        const parts = (await withRetry(() => getGroupParticipants(msg.client, msg.from), {
            delayMs: 1200, label: 'listmember metadata'
        })).filter(p => p.jid || p.lid)
        if (!parts.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Tidak Ada anggota terdeteksi')
        }

        const rows = []
        const seen = new Set()
        for (const p of parts) {
            const lid = String(p.jid ?? p.lid ?? '').replace(/@lid$/, '')
            const pn = cleanNum(p.phoneNumber) || (lid ? cleanNum(findByLid(lid)?.number) : '')
            if (!pn) continue
            if (seen.has(pn)) continue
            seen.add(pn)
            const cache = (lid && findByLid(lid)) || findByNumber(pn)
            const name = (cache?.name || p.displayName || '').trim() || 'Tanpa Nama'
            const tag = (p.isAdmin || p.isSuperAdmin) ? '👑 ' : ''
            rows.push({ pn, name, tag, admin: !!p.isAdmin || !!p.isSuperAdmin })
        }
        if (!rows.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Tidak Ada nomor anggota yang bisa diambil')
        }

        const body = `👥 Members ${getGroup(msg.from)?.Subject ? '' + getGroup(msg.from).Subject : ''}\nTotal: ${rows.length} Member`
        const footerText = rows.map((r, i) => `${i + 1}. ${r.tag}${r.name} — ${fmtPn(r.pn)}`).join('\n')

        const params = {
            currency: 'IDR',
            payment_type: 'upr',
            total_amount: { value: 0, offset: 100 },
            reference_id: randRefId(),
            type: 'physical-goods',
            order: { status: 'pending', order_type: 'PAYMENT_REQUEST' },
            payment_settings: rows.map(r => ({
                type: 'payment_account',
                payment_account: {
                    account_type: 'digital_wallet',
                    identifier_type: 'phone_number',
                    identifier_value: fmtPn(r.pn),
                    institution_name: rand(WALLETS),
                    beneficiary_name: (r.tag + r.name).trim()
                }
            }))
        }

        const btnJson = JSON.stringify(params)
        await msg.client.message.send(msg.from, {
            interactiveMessage: {
                body: { text: body },
                footer: { text: footerText },
                nativeFlowMessage: {
                    messageVersion: 1,
                    buttons: [{ name: 'review_and_pay', buttonParamsJson: btnJson }]
                }
            }
        }, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('listmember', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'listmember', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['listmember'],
        Alias: ['members', 'memberlist'],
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
            '\u2318 listmember',
            '',
            '\u2753 Gunakan ;;listmember Untuk Menampilkan Daftar Member Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
