import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { findByLid, findByNumber } from '../../lib/handler/lid-cache.js'
import { getGroup } from '../../lib/handler/groupfetch.js'
import { getOwnerNumbers, getPairingNumber } from '../../lib/handler/owner-store.js'

const WALLETS = ['DANA', 'GoPay', 'OVO', 'ShopeePay', 'LinkAja']

const rand = (arr) => arr[Math.floor(Math.random() * arr.length)]
const cleanNum = (v) => String(v ?? '').replace(/\D/g, '')
const fmtPn = (pn) => (pn ? `+${pn.slice(0, 2)} ${pn.slice(2)}` : '')

function randRefId() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    let s = ''
    for (let i = 0; i < 10; i++) s += chars[Math.floor(Math.random() * chars.length)]
    return s
}

function kumpulkanOwner(botNum) {
    const nums = [...new Set([...getOwnerNumbers(), botNum].map(cleanNum).filter(Boolean))]
    return nums.map((pn) => {
        const cache = findByNumber(pn)
        const lid = cleanNum(cache?.lid)
        const name = String((lid && findByLid(lid)?.name) || cache?.name || '').trim() || 'Owner'
        return { pn, name, isBot: !!botNum && pn === botNum }
    })
}

function buatParams(rows) {
    return {
        currency: 'IDR',
        payment_type: 'upr',
        total_amount: { value: 0, offset: 100 },
        reference_id: randRefId(),
        type: 'physical-goods',
        order: { status: 'pending', order_type: 'PAYMENT_REQUEST' },
        payment_settings: rows.map((o) => ({
            type: 'payment_account',
            payment_account: {
                account_type: 'digital_wallet',
                identifier_type: 'phone_number',
                identifier_value: fmtPn(o.pn),
                institution_name: rand(WALLETS),
                beneficiary_name: o.name
            }
        }))
    }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const botNum = cleanNum(getPairingNumber())
        const rows = kumpulkanOwner(botNum)
        if (!rows.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.kosong.join('\n'))
        }

        const subjek = msg.isGroup ? getGroup(msg.from)?.Subject : ''
        await msg.client.message.send(msg.from, {
            interactiveMessage: {
                body: { text: `👑 Owner ${subjek ? '· ' + subjek : ''} · ${rows.length} Orang` },
                footer: {
                    text: rows
                        .map((o, i) => `${i + 1}. ${o.name} — ${fmtPn(o.pn)}${o.isBot ? ' (Bot)' : ''}`)
                        .join('\n')
                },
                nativeFlowMessage: {
                    messageVersion: 1,
                    buttons: [
                        { name: 'review_and_pay', buttonParamsJson: JSON.stringify(buatParams(rows)) }
                    ]
                }
            }
        }, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('listowner', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'listowner', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['listowner'],
        Alias: ['listowners', 'ownerlist'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Mengambil Daftar Owner, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Daftar Owner Berhasil Ditampilkan.'],
        kosong: ['⚠️ Belum Ada Owner Terdaftar.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}