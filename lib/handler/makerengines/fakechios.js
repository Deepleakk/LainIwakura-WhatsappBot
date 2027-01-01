/**
 * Wrapper tipis ke `lib/media/pure/fakechios.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.fakechios`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeFakeChannel } from '../../media/pure/fakechios.js'
