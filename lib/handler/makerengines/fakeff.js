/**
 * Wrapper untuk package npm `fake-ff` (generator kartu lobby Free Fire palsu).
 * Package ini TIDAK termasuk di package.json bawaan Lain Iwakura — install dulu:
 *   npm install fake-ff
 */
export async function makeFakeFF({ username, lobby }) {
  let generateFF
  try {
    ;({ default: generateFF } = await import('fake-ff'))
  } catch {
    throw new Error('Package "fake-ff" belum terinstall. Jalankan: npm install fake-ff')
  }

  const opts = { username }
  if (lobby !== undefined) opts.lobby = lobby

  const result = await generateFF(opts)
  // Package mengembalikan buffer/base64/url tergantung versi — normalisasi ke Buffer.
  if (Buffer.isBuffer(result)) return result
  if (result?.buffer) return result.buffer
  if (typeof result === 'string' && result.startsWith('http')) {
    const axios = (await import('axios')).default
    const res = await axios.get(result, { responseType: 'arraybuffer' })
    return Buffer.from(res.data)
  }
  throw new Error('Format hasil dari package "fake-ff" tidak dikenali')
}
