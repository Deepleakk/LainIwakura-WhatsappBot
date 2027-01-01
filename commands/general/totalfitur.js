import process from 'node:process'
import { getConfig } from '../../lib/handler/session-config.js'
import { commands as cmdRegistry } from '../../lib/handler/commandLoader.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

function hitungFitur(registry) {
    const seen = new Set()
    let total = 0
    for (const [, cmd] of registry) {
        const m = cmd?.meta
        if (!m || seen.has(m)) continue
        seen.add(m)
        if (m.Active === false) continue
        for (const name of (m.Name || [])) if (name) total++
    }
    return total
}

function buatParams(config, total) {
    const botName = config.ConfigBot?.Bot?.Name || 'Bot'
    const price = Math.max(1, Math.round(process.memoryUsage().rss / 1048576))
    return {
        currency: 'USD',
        reference_id: botName,
        type: 'physical-goods',
        total_amount: { value: price, offset: 100 },
        payment_settings: [
            {
                type: 'pix_static_code',
                pix_static_code: {
                    merchant_name: botName,
                    key: String(config.ConfigBot?.Bot?.PairingNumber || '').replace(/\D/g, ''),
                    key_type: 'NUMBER'
                }
            }
        ],
        order: {
            status: 'completed',
            subtotal: { value: price, offset: 100 },
            order_type: 'ORDER',
            items: [
                { name: 'Total Commands', amount: { value: price, offset: 100 }, quantity: total }
            ]
        }
    }
}

async function run(msg, helper) {
    const config = getConfig()
    await msg.react('⏳').catch(() => {})
    try {
        const total = hitungFitur(cmdRegistry)
        const params = buatParams(config, total)
        await msg.client.message.send(msg.from, {
            interactiveMessage: {
                body: { text: '' },
                footer: { text: '' },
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
        if (debugAktif()) logError('totalfitur', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'totalfitur', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['totalfitur'],
        Alias: ['totalfeature', 'fitur'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Menghitung Total Fitur, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Total Fitur Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}