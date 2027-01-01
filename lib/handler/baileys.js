/**
 * baileys.js — shim utility Baileys untuk file yang butuh proto/generateWAMessage
 * tanpa harus konek socket Baileys.
 *
 * proto            → dari zapo-js (identik, same waproto)
 * generate*        → dari @whiskeysockets/baileys (pure util, no socket)
 */

export { proto } from 'zapo-js'
export { generateWAMessage, generateWAMessageFromContent, generateMessageIDV2 } from '@whiskeysockets/baileys'
