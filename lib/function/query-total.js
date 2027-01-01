export function parseQueryTotal(raw, { maks = 10 } = {}) {
    const baris = String(raw ?? '').split('|')
    const query = baris[0].trim()
    const totalRaw = (baris[1] ?? '').trim()
    if (!query) return { query: '', total: 1, salah: 'query' }
    if (totalRaw === '') return { query, total: 1 }
    if (!/^\d+$/.test(totalRaw)) return { query, total: 1, salah: 'total' }
    return { query, total: Math.min(Math.max(parseInt(totalRaw, 10), 1), maks) }
}

export default { parseQueryTotal }