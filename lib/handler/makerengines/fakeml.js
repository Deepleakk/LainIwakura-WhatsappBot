/**
 * Wrapper untuk package npm `fake-ml` (generator kartu rank Mobile Legends palsu).
 * Package ini TIDAK termasuk di package.json bawaan Lain Iwakura — install dulu:
 *   npm install fake-ml
 */
export async function makeFakeML({ avatar, username, rank, border }) {
  let generateCard
  try {
    ;({ default: generateCard } = await import('fake-ml'))
  } catch {
    throw new Error('Package "fake-ml" belum terinstall. Jalankan: npm install fake-ml')
  }

  const result = await generateCard({
    avatar,
    username,
    rank: rank || 'imo',
    border: border ?? 11
  })

  if (Buffer.isBuffer(result)) return result
  if (result?.buffer) return result.buffer
  if (typeof result === 'string' && result.startsWith('http')) {
    const axios = (await import('axios')).default
    const res = await axios.get(result, { responseType: 'arraybuffer' })
    return Buffer.from(res.data)
  }
  throw new Error('Format hasil dari package "fake-ml" tidak dikenali')
}
