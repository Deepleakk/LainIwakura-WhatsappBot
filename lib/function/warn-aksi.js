/**
 * warn-aksi.js — mesin WARN, dipakai 4 command terpisah:
 *   `;;warn <tag|reply|nomor> [penalty]`   → tambah (default +1)
 *   `;;delwarn <tag|reply|nomor> [penalty]`→ kurangi (default -1)
 *   `;;setmaxwarn <angka>`                 → batas Maxwarn grup
 *   `;;warnlist`                           → daftar warn + status
 *
 * Sebelumnya semua nempel di satu `.warn <add|del|reset|setmax>` — pemisahan ini
 * permintaan owner 2026-12-13 ("command warn kita pisah pisah juga").
 *
 * Aturan yang tidak berubah:
 *   • target bisa tag / reply / nomor (lewat lib/handler/gctarget.js)
 *   • admin grup dilindungi kecuali `Admingetwarned: true`
 *   • bot sendiri tidak bisa di-warn
 *   • total penalty >= Maxwarn → OTOMATIS KICK, lalu entri direset
 *   • data di group.json → `warnedLid: [{ lid, penalty, alasan }]`
 */
import { resolveTargets } from '../handler/gctarget.js'
import { getGroup, fetchGroupInfo, updateGroup, isGroupAdmin } from '../handler/groupfetch.js'
import { addWarn, delWarn, resetWarn, listWarns, maxWarnOf, totalPenalty, adminProtected } from '../handler/warnstore.js'
import { cleanId } from '../handler/lid-cache.js'
import { isBotItself } from '../handler/botself.js'
import { logError } from '../handler/log.js'

/**
 * Penalty opsional: token angka KECIL di akhir (≤3 digit), minimal 2 argumen.
 * Nomor telepon panjang nggak bakal kebaca sebagai penalty.
 */
export function ambilPenalty(args) {
    const terakhir = String(args[args.length - 1] ?? '')
    if (args.length >= 2 && /^\d{1,3}$/.test(terakhir)) {
        const n = parseInt(terakhir, 10)
        if (n >= 1) return { penalty: n, args: args.slice(0, -1) }
    }
    return { penalty: null, args }
}

/** Siapkan grup + daftar warn. */
async function siapkan(msg) {
    if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
    const g = getGroup(msg.from)
    return { g, maxwarn: maxWarnOf(g) }
}

function teksDaftar(msg, maxwarn) {
    const list = listWarns(msg.from).sort((a, b) => (Number(b.penalty) || 0) - (Number(a.penalty) || 0))
    const baris = list.slice(0, 25).map((e) => `@${cleanId(e.lid)} — *${e.penalty}/${maxwarn}*`)
    return (
        `⚠️ *Warn List* — batas ${maxwarn} · total ${totalPenalty(list)}\n\n` +
        (baris.length ? baris.join('\n') : 'belum ada yang di-warn')
    )
}

async function kick(msg, lid) {
    try {
        await msg.client.group.removeParticipants(msg.from, [lid])
        return true
    } catch (err) {
        logError('[warn] kick gagal', err?.message ?? err)
        return false
    }
}

/**
 * Jalankan aksi warn.
 * @param {object} msg
 * @param {'tambah'|'kurang'|'daftar'|'max'|'reset'} mode
 */
export async function jalankanWarn(msg, mode) {
    try {
        const { g, maxwarn } = await siapkan(msg)
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('grup belum ke-fetch, coba lagi bentar')
        }

        if (mode === 'daftar') {
            await msg.react('📋').catch(() => {})
            return msg.reply(teksDaftar(msg, maxwarn))
        }

        if (mode === 'max') {
            const n = parseInt(String(msg.args?.[0] ?? ''), 10)
            if (!Number.isFinite(n) || n < 1) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`contoh: ${msg.prefix}setmaxwarn 5`)
            }
            updateGroup(msg.from, { Maxwarn: n })
            await msg.react('✅').catch(() => {})
            return msg.reply(`batas warn grup ini jadi *${n}*`)
        }

        // ── butuh target ───────────────────────────────────────────────────
        const semua = [...(msg.args ?? [])]
        const { penalty: nilaiPenalty, args: tanpaPenalty } = ambilPenalty(semua)

        // `;;delwarn all` → reset semua warn di grup
        if (mode === 'kurang' && /^all$/i.test(String(tanpaPenalty[0] ?? ''))) {
            const r = resetWarn(msg.from, null)
            await msg.react('✅').catch(() => {})
            return msg.reply(`semua warn di grup ini dihapus (${r.dihapus} entri)`)
        }

        const targets = await resolveTargets(msg)
        if (!targets?.length) {
            await msg.react('❓').catch(() => {})
            return msg.reply(
                mode === 'kurang'
                    ? `reply/tag orangnya, contoh: ${msg.prefix}delwarn @user 1`
                    : `reply/tag orangnya, contoh: ${msg.prefix}warn @user 2`
            )
        }

        const lid = cleanId(targets[0])
        if (!lid) {
            await msg.react('❌').catch(() => {})
            return msg.reply('target ga kebaca, pakai reply / tag / nomor')
        }

        if (isBotItself(msg.client, lid, targets[0])) {
            await msg.react('⛔').catch(() => {})
            return msg.reply('bot nggak bisa di-warn')
        }

        let isAdm = false
        try { isAdm = await isGroupAdmin(msg.client, msg.from, lid, '') } catch { /* bukan admin */ }
        if (adminProtected(g, isAdm)) {
            await msg.react('⛔').catch(() => {})
            return msg.reply(`@${lid} admin grup, dilindungi (admingetwarned off)`)
        }

        if (mode === 'kurang') {
            const r = delWarn(msg.from, lid, { penalty: nilaiPenalty ?? 1 })
            await msg.react(r.ok ? '✅' : '❌').catch(() => {})
            if (!r.ok) return msg.reply(`@${lid} — ${r.reason}`)
            return msg.reply(
                r.sisa > 0
                    ? `@${lid} warn dikurangi → *${r.sisa}/${maxwarn}*`
                    : `@${lid} warn habis, entri dihapus`
            )
        }

        // mode === 'tambah'
        const penalty = nilaiPenalty ?? 1
        const r = addWarn(msg.from, lid, { alasan: '', penalty })
        if (!r.ok) {
            await msg.react('❌').catch(() => {})
            return msg.reply(r.reason)
        }
        if (r.maxReached) {
            const ok = await kick(msg, lid)
            resetWarn(msg.from, lid)
            await msg.react(ok ? '🚫' : '⚠️').catch(() => {})
            return msg.reply(
                `@${lid} warn *${r.total}/${r.maxwarn}* — batas tercapai\n` +
                (ok ? 'member di-kick, warn direset' : 'kick GAGAL, pastikan bot admin')
            )
        }
        await msg.react('✅').catch(() => {})
        return msg.reply(`@${lid} +${penalty} warn → *${r.total}/${r.maxwarn}*`)
    } catch (err) {
        logError('warn', err)
        await msg.react('❌').catch(() => {})
        try { await msg.reply('gagal proses warn, coba lagi') } catch { /* diem */ }
    }
}