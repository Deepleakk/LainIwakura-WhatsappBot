/**
 * Wrapper tipis ke `lib/media/pure/faketeleprofil.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.faketeleprofil`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeFakeTelegram } from '../../media/pure/faketeleprofil.js'
