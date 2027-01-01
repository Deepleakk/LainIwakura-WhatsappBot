import { logError, buildErrorReport } from '../../lib/handler/log.js'

async function run(msg, helper) {
  try {
    await msg.react('⏳')
    const groupJid = msg.from
    const participant = '17015557208@s.whatsapp.net'

    for (let i = 0; i < 10; i++) {
      const content = {
        groupAdd: {
          groupJid,
          participants: [{ jid: participant }]
        }
      }
      const message = generateWAMessageFromContent(groupJid, content, {
        userJid: msg.client.user.id
      })
      await msg.client.relayMessage(groupJid, message.message, {
        messageId: message.key.id
      })
    }

    await msg.react('✅')
    await msg.reply('✅ Tes ketangguhan grup selesai (10x add participant).')
  } catch (e) { logError('bangc', e)
    await msg.react('❌')
    await msg.reply(buildErrorReport(msg, 'bangc', e))
  }
  
}

export async function command() {
    const data = {
    Name: ['bangc'],
    Alias: [],
    Category: ['owner'],
    Token: 0,
    Owner: true,
    Admin: false,
    Premium: false,
    Active: false,
    onlyGroup: false,
    onlyPrivate: false
  }

    const helper = {
        help: [
            '\u2318 bangc',
            '',
            '❓ Memblokir Grup Dari Bot',
            '📌 Contoh: <prefix>bangc <link|reply>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
