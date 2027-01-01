/**
 * Wrapper tipis ke `lib/media/pure/fakegcios.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.fakegcios`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeFakeGroup } from '../../media/pure/fakegcios.js'
