import { getConfig, saveConfig, getConfigPath } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import {
    ROOT_DEFAULT as ROOT,
    cekUpdate,
    pasangFile,
    mergeConfig,
    jalankanNpmInstall,
    nodeModulesTidakAda
} from '../../lib/function/updater.js'

/**
 * .update — sinkronisasi kode dari GitHub.
 *
 *   .update        cek perubahan (dry-run, tanpa ubah apa pun)
 *   .update yes    eksekusi: download file baru + yang berubah, merge config,
 *                  npm install otomatis kalau package.json berubah / node_modules
 *                  belum ada.
 *
 * Sumber diatur di config.json → blok "update":
 *   "update": { "repo": "user/nama-repo", "branch": "main", "token": "" }
 *
 * Aturan main (sama dengan auto-update boot di lib/function/updater.js):
 *  • HANYA folder/file runtime yang disinkronkan (allowlist di updater.js).
 *  • .auth/ · node_modules/ · database/ · agent-helper/ · *.zip TIDAK disentuh.
 *  • config.json TIDAK pernah ditimpa — hanya key yang BELUM ADA yang ditambah
 *    (nilai panel selalu menang).
 *  • Tidak pernah menghapus file — file lama yang ada di panel dibiarkan.
 */

const MAKS_TAMPIL = 15

function barisDaftar(tanda, daftar) {
    const tampil = daftar.slice(0, MAKS_TAMPIL).map((p) => `${tanda} \`${p}\``)
    if (daftar.length > MAKS_TAMPIL) {
        tampil.push(`… +${daftar.length - MAKS_TAMPIL} lagi`)
    }
    return tampil
}

/* ── inti ── */
async function jalankan(msg, mode) {
    const pfx = msg.prefix || ''
    const cek = await cekUpdate({ root: ROOT, config: getConfig() })
    if (!cek.ok) {
        if (cek.alasan === 'sumber-kosong') {
            return msg.reply(
                `❌ *Belum ada sumber update.*\nIsi dulu \`config.json\` → blok \`update\`:\n` +
                `\`\`\`\n"update": { "repo": "user/repo", "branch": "main", "token": "" }\n\`\`\`\n` +
                `token wajib kalau repo private.`
            )
        }
        throw new Error(cek.alasan || 'gagal cek update')
    }

    const src = cek.src
    const { baru, berubah, lokalOnly, pohon, keyConfig, remoteConfig } = cek
    const ada = baru.length + berubah.length

    const sumber = `📡 *UPDATE* — \`${src.repo}\`@${src.branch}\n`
    const ringkas = [
        `➕ baru: *${baru.length}*`,
        `✏️ berubah: *${berubah.length}*`,
        `🔑 config.json key baru: *${keyConfig}*`,
        lokalOnly.length ? `📦 lokal saja (dibiarkan): *${lokalOnly.length}*` : null
    ].filter(Boolean).join('\n')

    if (mode !== 'yes') {
        if (!ada && !keyConfig) {
            await msg.react('✅').catch(() => {})
            return msg.reply(`${sumber}✅ *Sudah terbaru*, tidak ada yang perlu diunduh.`)
        }
        const daftar = [
            ...barisDaftar('➕', baru),
            ...barisDaftar('✏️', berubah)
        ]
        await msg.react('✅').catch(() => {})
        return msg.reply(
            `${sumber}${ringkas}\n\n${daftar.join('\n')}\n\n` +
            `Ketik *${pfx}update yes* buat eksekusi.`
        )
    }

    const perluNpm = berubah.includes('package.json') || nodeModulesTidakAda(ROOT)
    if (!ada && !keyConfig && !perluNpm) {
        await msg.react('✅').catch(() => {})
        return msg.reply(`${sumber}✅ Tidak ada perubahan — sudah terbaru.`)
    }

    // ── eksekusi: download file baru/berubah (paralel) ──
    const gagal = []
    let ok = 0
    if (ada) {
        const r = await pasangFile({ root: ROOT, src, pohon, daftar: [...baru, ...berubah] })
        ok = r.ok
        gagal.push(...r.gagal)
    }

    // ── config.json → merge (tambah key yang hilang saja) ──
    let keyBaru = 0
    try {
        keyBaru = mergeConfig({
            root: ROOT,
            config: getConfig(),
            configPath: getConfigPath(),
            saveConfig,
            remoteConfig
        })
    } catch (err) {
        gagal.push(`config.json — ${String(err?.message || err).slice(0, 80)}`)
    }

    // ── npm install otomatis kalau package.json berubah / node_modules belum ada ──
    const pkgBerubah = berubah.includes('package.json')
    let npm = null
    if (perluNpm) {
        npm = await jalankanNpmInstall(ROOT)
    }

    const laporan = [
        sumber,
        `✅ terpasang: *${ok}* file`,
        keyBaru ? `🔑 config.json: *${keyBaru}* key baru ditambahkan` : null,
        gagal.length ? `❌ gagal: *${gagal.length}*` : null,
        pkgBerubah ? `📦 package.json berubah` : null,
        npm ? (npm.ok
            ? `📦 \`npm install\` selesai${pkgBerubah ? ' (package.json berubah)' : ' (node_modules belum ada)'}`
            : `❌ \`npm install\` gagal: ${String(npm.error || npm.output || '').slice(-160)}`
        ) : null
    ].filter(Boolean).join('\n')

    const adaPerubahanLib = [...baru, ...berubah].some((p) => p.startsWith('lib/') || p === 'index.js')
    const catatan = adaPerubahanLib
        ? `\n\nℹ️ Ada perubahan \`lib/\`/\`index.js\` → jalankan *${pfx}restart* biar ke-load ulang. (command baru/berubah otomatis kebaca)`
        : `\n\nℹ️ Command sudah otomatis kebaca ulang, tidak perlu restart.`

    await msg.react(gagal.length || (npm && !npm.ok) ? '⚠️' : '✅').catch(() => {})
    return msg.reply(
        laporan +
        (gagal.length ? `\n\n${gagal.slice(0, 5).join('\n')}` : '') +
        catatan
    )
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const arg = String(msg.text ?? '').trim().toLowerCase()
        const mode = ['yes', 'install', 'ya', 'y'].includes(arg) ? 'yes' : 'check'
        await jalankan(msg, mode)
    } catch (err) {
        if (debugAktif()) logError('update', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'update', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['update'],
        Alias: ['cekupdate', 'sync'],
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
            '⌘ 𝕦𝕡𝕕𝕒𝕥𝕖',
            '',
            '❓ Sinkronisasi kode bot dari GitHub: cek lalu pasang file baru/berubah. config.json hanya digabung (key baru ditambah), tidak pernah ditimpa.',
            '📌 Contoh: <prefix>update — cek perubahan dulu',
            '📌 Contoh: <prefix>update yes — eksekusi unduhan'
        ],
        proses: ['⏳ Sedang Mengecek Update Dari GitHub, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Gagal Mengecek Update!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
