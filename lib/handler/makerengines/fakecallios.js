/**
 * Wrapper tipis ke `lib/media/pure/fakecallios.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.fakecallios`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeFakeCallIos } from '../../media/pure/fakecallios.js'
