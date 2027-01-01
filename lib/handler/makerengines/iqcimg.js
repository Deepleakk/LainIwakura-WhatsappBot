/**
 * Wrapper tipis ke `lib/media/pure/iqcimg.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.iqcimg`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeSavedContact } from '../../media/pure/iqcimg.js'
