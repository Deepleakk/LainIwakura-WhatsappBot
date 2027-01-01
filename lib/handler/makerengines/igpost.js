/**
 * Wrapper tipis ke `lib/media/pure/igpost.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.igpost`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeIgStory } from '../../media/pure/igpost.js'
