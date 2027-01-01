/**
 * session-config.js — config.json per-session via AsyncLocalStorage.
 *
 * Bot utama pake config.json root. jadibot punya config SENDIRI di
 * jadibot/<nama>/config.json (copy dari root pas pertama kali start).
 *
 * Pola sama kayak lidCacheScope: handleMessage dibungkus configScope.run()
 * jadi SEMUA baca/tulis config (prefix, Owner, Mode, AutoRead) di dalam
 * handler otomatis kena config session itu — tanpa ngubah signature fungsi.
 *
 *   import { getConfig, saveConfig, configScope } from '.../session-config.js'
 *   const cfg = getConfig()              // config session aktif (fallback root)
 *   cfg.ConfigBot.Bot.Prefix = ['!']
 *   saveConfig()                          // tulis ke path session aktif
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs'
import { dirname } from 'node:path'
import mainConfig from '../../config.json' with { type: 'json' }

export const configScope = new AsyncLocalStorage()

const MAIN_PATH = './config.json'
export const MAIN_CONFIG_PATH = MAIN_PATH

// config object + path untuk session yang lagi jalan (via scope)
const current = () => configScope.getStore() ?? { config: mainConfig, path: MAIN_PATH }

export const getConfig = () => current().config
export const getConfigPath = () => current().path

/**
 * Serialize config.json biar RAPI:
 *  • array isi primitif (Owner/Prefix) ditulis SATU BARIS → "Prefix": ["<", "."]
 *    (kalau tiap prefix baru bikin array jadi multi-baris, config jadi panjang)
 *  • objektif/dalamnya tetep indent 2 kayak biasa
 */
export function stringifyConfig(cfg) {
    const json = JSON.stringify(cfg, null, 2)
    // array isi primitif (Owner/Prefix/dll) → SATU BARIS biar config ga molor
    const PRIM = '"(?:[^"\\\\]|\\\\.)*"|-?\\d+(?:\\.\\d+)?|true|false|null'
    const re = new RegExp(`\\[\\n\\s+((?:${PRIM})(?:,\\n\\s+(?:${PRIM}))*)\\n\\s+\\]`, 'g')
    return json.replace(re, (_m, isi) => `[${isi.split(/,\n\s+/).join(', ')}]`)
}

/**
 * Simpan daftar owner: **1 nomor → STRING** ("Owner": "628xx"), >1 → array.
 * Ini yg bikin config ga perlu array buat 1 owner (permintaan user).
 */
export function setConfigOwners(list) {
    const bersih = [...new Set((list ?? [])
        .flatMap(v => String(v ?? '').split(','))
        .map(v => v.trim())
        .filter(Boolean))]
    const cfg = getConfig()
    if (!cfg.ConfigBot) cfg.ConfigBot = {}
    if (!cfg.ConfigBot.Bot) cfg.ConfigBot.Bot = {}
    cfg.ConfigBot.Bot.Owner = bersih.length === 1 ? bersih[0] : bersih
    saveConfig(cfg)
    return cfg.ConfigBot.Bot.Owner
}

// tulis config session aktif. kalo mutasi objek in-place, tinggal saveConfig()
// tanpa argumen. Path dikunci biar per-session (jadibot nulis ke dir-nya sendiri).
export function saveConfig(cfg = getConfig(), path = getConfigPath()) {
    writeFileSync(path, stringifyConfig(cfg))
    return cfg
}

// deep-copy config root (strip fungsi/kosong) — buat init config jadibot baru
export function cloneMainConfig() {
    return JSON.parse(JSON.stringify(mainConfig))
}

// load / bikin config jadibot. Sekali bikin, sisanya baca dari disk
// (perubahan prefix/mode user awet antar restart).
export function loadJadibotConfig(name, number = '') {
    const path = `./jadibot/${name}/config.json`
    if (existsSync(path)) {
        try {
            return { config: JSON.parse(readFileSync(path, 'utf8')), path }
        } catch { /* file rusak → bikin ulang dari root */ }
    }
    const cfg = cloneMainConfig()
    mkdirSync(dirname(path), { recursive: true })
    // Owner jadibot = Owner bot utama (tetap bisa kontrol sesi ini) +
    // nomor pemilik sesi jadibot sendiri. JANGAN replace — merge aja,
    // jadi nomor owner utama ga ilang dari config jadibot.
    const mainOwners = (Array.isArray(cfg.ConfigBot.Bot.Owner) ? cfg.ConfigBot.Bot.Owner : [cfg.ConfigBot.Bot.Owner])
        .flatMap(v => String(v ?? '').split(','))
        .map(v => v.trim())
        .filter(Boolean)
    const merged = [...mainOwners]
    if (number && !merged.includes(number)) merged.push(number)
    cfg.ConfigBot.Bot.Owner = merged.length === 1 ? merged[0] : merged
    cfg.ConfigBot.Bot.PairingNumber = number || ''
    cfg.ConfigBot.Bot.sessionId = name
    // default prefix jadibot: '.' (user minta). utama tetep root config.
    cfg.ConfigBot.Bot.Prefix = ['.']
    writeFileSync(path, stringifyConfig(cfg))
    return { config: cfg, path }
}

export { mainConfig }
