import { commands as cmdRegistry } from './commandLoader.js'
import { kategoriDisembunyikan } from './nsfw.js'

export function kumpulkanKategori(nsfw = false) {
    const seen = new Set()
    const cats = {}
    for (const [, cmd] of cmdRegistry) {
        const m = cmd?.meta
        if (!m || seen.has(m)) continue
        seen.add(m)
        if (m.Active === false) continue
        const cat = (m.Category?.[0] || 'lain').toLowerCase()
        if (kategoriDisembunyikan(cat, nsfw)) continue
        if (!cats[cat]) cats[cat] = []
        for (const name of (m.Name || [])) {
            if (name) cats[cat].push(name.toLowerCase())
        }
    }
    return cats
}

export function urutkanKategori(cats, urutan = ['general', 'group', 'tools', 'ai', 'fun', 'nsfw', 'owner']) {
    return [
        ...urutan.filter((c) => cats[c]),
        ...Object.keys(cats).filter((c) => !urutan.includes(c))
    ]
}

export default { kumpulkanKategori, urutkanKategori }