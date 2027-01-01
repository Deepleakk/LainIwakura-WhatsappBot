/**
 * jobs/maker.js — job renderer `lib/handler/makerengines/*` buat child process pool.
 *
 * Logika render-nya ada di `lib/media/pure/*.js` (single source of truth);
 * file ini cuma jembatan nama op → fungsi. Import pure module aman di top-level
 * karena modul-modul itu ga nge-load Skia sampai fungsinya dipanggil.
 *
 * op (semua hasil = Buffer PNG):
 *   maker.fakechios       { ppBuffer, nama, pengikut, jam }
 *   maker.fakegcios       { ppBuffer, nama, anggota }
 *   maker.fakecallandro   { ppBuffer, nama, durasi }
 *   maker.fakecallios     { ppBuffer, nama, durasi }
 *   maker.faketeleprofil  { ppBuffer, nama, ponsel, bio, username }
 *   maker.igimg           { photoBuffer, ppBuffer, nama, username }
 *   maker.igpost          { profilePhotoBuffer, mainPhotoBuffer, username?, like?, comment?, repost? }
 *   maker.igqc            { text, imgBuffer?, menuTimeStr }
 *   maker.iqcdark         { text?, time?, imgBuffer?, caption? }
 *   maker.iqcimg          { namaAtas, namaBawah, waktu, photoBuffer? }
 *   maker.ttqc            { username, chatText, avatarBuffer }
 *   maker.canvasfakechat  { name, text, ppBuffer, timeStr, unreadCount? }
 *
 * `maker.fakeml` SENGAJA ga ada: package `fake-ml` nulis file temp ke disk lalu
 * balikin PATH (bukan buffer), dan wrapper lama sendiri udah throw sebelum
 * ngembaliin hasil. Biar perilakunya persis, command-nya tetap lewat media-jalan.
 */
import { makeFakeChannel } from '../../media/pure/fakechios.js'
import { makeFakeGroup } from '../../media/pure/fakegcios.js'
import { makeFakeCallAndro } from '../../media/pure/fakecallandro.js'
import { makeFakeCallIos } from '../../media/pure/fakecallios.js'
import { makeFakeTelegram } from '../../media/pure/faketeleprofil.js'
import { makeIgImg } from '../../media/pure/igimg.js'
import { makeIgStory } from '../../media/pure/igpost.js'
import { makeIgQc } from '../../media/pure/igqc.js'
import { makeIqcDark } from '../../media/pure/iqcdark.js'
import { makeSavedContact } from '../../media/pure/iqcimg.js'
import { makeTtqc } from '../../media/pure/ttqc.js'
import { renderFakeChat } from '../../media/pure/canvasfakechat.js'

export const JOBS_MAKER = {
    /** fake channel WhatsApp (iOS) */
    async 'maker.fakechios'(p = {}) {
        return makeFakeChannel(p)
    },

    /** fake grup WhatsApp (iOS) */
    async 'maker.fakegcios'(p = {}) {
        return makeFakeGroup(p)
    },

    /** fake panggilan WhatsApp (Android) */
    async 'maker.fakecallandro'(p = {}) {
        return makeFakeCallAndro(p)
    },

    /** fake panggilan WhatsApp (iOS) */
    async 'maker.fakecallios'(p = {}) {
        return makeFakeCallIos(p)
    },

    /** fake profil Telegram */
    async 'maker.faketeleprofil'(p = {}) {
        return makeFakeTelegram(p)
    },

    /** frame story Instagram */
    async 'maker.igimg'(p = {}) {
        return makeIgImg(p)
    },

    /** mockup story Instagram */
    async 'maker.igpost'(p = {}) {
        return makeIgStory(p)
    },

    /** chat quote Instagram */
    async 'maker.igqc'(p = {}) {
        return makeIgQc(p)
    },

    /** chat quote iPhone (dark) */
    async 'maker.iqcdark'(p = {}) {
        return makeIqcDark(p)
    },

    /** kontak tersimpan gaya WhatsApp */
    async 'maker.iqcimg'(p = {}) {
        return makeSavedContact(p)
    },

    /** chat quote TikTok */
    async 'maker.ttqc'(p = {}) {
        return makeTtqc(p)
    },

    /** screenshot fake chat WhatsApp */
    async 'maker.canvasfakechat'(p = {}) {
        return renderFakeChat(p)
    },
}

export default JOBS_MAKER
