import { bachar, equipment_stats, equipment_names, rarity_bonus, weapon_level_preset } from '../../lib/scraper/bluearchive-characters.js'
import { RichForward } from '../../lib/function/richforward.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { fetchBinary } from '../../lib/function/net-v4.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'

function escapeHtml(str = '') {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function parseSkillName(rawName = '') {
    const raw = String(rawName).trim()
    if (!raw) return { en: '-', jp: '' }
    if (raw.includes('—')) {
        const parts = raw.split('—').map(p => p.trim())
        const isFirstJp = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]/.test(parts[0])
        if (isFirstJp) {
            return { jp: parts[0], en: parts[1] || parts[0] }
        } else {
            return { en: parts[0], jp: parts[1] || '' }
        }
    }
    const jpMatch = raw.match(/[\u3000-\u303f\u3040-\u309f\u30a0-\u30ff\uff00-\uff9f\u4e00-\u9faf]+.*$/)
    if (jpMatch) {
        const jp = jpMatch[0].trim()
        const en = raw.replace(jp, '').trim() || jp
        return { en, jp }
    }
    return { en: raw, jp: '' }
}

function cleanSkillDesc(raw) {
    if (!raw || typeof raw !== 'string') return '-'
    return raw.replace(/\n\n[\s\S]*$/, '').trim()
}

function cleanSkillLevels(rawLevels = {}) {
    const out = {}
    for (const [k, v] of Object.entries(rawLevels || {})) {
        const label = k.replace('lv_', 'Lv ')
        out[label] = cleanSkillDesc(v)
    }
    return out
}

async function loadOptimizedBase64(url, size = 130, { fit = 'cover' } = {}) {
    if (!url || typeof url !== 'string') return ''
    try {
        const buf = await fetchBinary(url, { tries: 3, timeout: 15000 })
        if (!buf?.length) return ''
        const webp = await jalankanSharp('sharp.webpResize', {
            buffer: buf, width: size, height: size, fit, quality: 80
        })
        return `data:image/webp;base64,${webp.toString('base64')}`
    } catch {
        return ''
    }
}

async function loadBgBase64(url) {
    if (!url || typeof url !== 'string') return ''
    try {
        const buf = await fetchBinary(url, { tries: 3, timeout: 15000 })
        if (!buf?.length) return ''
        const webp = await jalankanSharp('sharp.webpBlur', {
            buffer: buf, width: 420, height: 236, blur: 3, quality: 55
        })
        return `data:image/webp;base64,${webp.toString('base64')}`
    } catch {
        return ''
    }
}

async function run(msg, helper) {
    const query = (msg.args ?? []).join(' ').trim()
    if (!query) return msg.reply(`cari karakter blue archive · contoh: ${msg.prefix}bachar Hoshino`)

    await msg.react('⏳').catch(() => {})

    try {
        const [_, listRes] = await bachar({ query: {} })
        const allList = listRes?.data || []
        const qLower = query.toLowerCase().replace(/[«»"]/g, '').trim()

        const matched = allList.find(c => c.name.toLowerCase() === qLower)
            || allList.find(c => c.name.toLowerCase().startsWith(qLower))
            || allList.find(c => c.name.toLowerCase().includes(qLower))
            || allList.find(c => qLower.includes(c.name.toLowerCase()))

        const targetName = matched?.name || query
        const [infoStatus, infoRes] = await bachar({ info: targetName })
        const c = infoRes.data?.[0]

        if (!c || !c.role) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`karakter "${query}" nggak ketemu`)
        }

        const rich = new RichForward(msg.client)
        rich.setTitle(`Blue Archive: ${c.name}`)

        rich.addText(
            `*${c.full_name || c.name}*\n` +
            `School: ${c.school || '-'}\n` +
            `Role: ${c.role || '-'} (${c.combat_class || '-'})\n` +
            `Attack: ${c.attack_type || '-'} | Armor: ${c.armor_type || '-'}\n` +
            `Birthday: ${c.birthday || '-'} | Height: ${c.height || '-'}\n` +
            `CV: ${c.voice || '-'}\n` +
            `---`
        )

        const rawImg = matched?.image || c.image?.profile_image || c.image?.portrait || ''
        const avatarUrl = rawImg ? rawImg.replace(/\/\d+px-/, '/240px-') : ''
        const avatarBase64 = await loadOptimizedBase64(avatarUrl, 130)

        const weaponImgUrl = c.image?.weapon || ''
        const weaponBase64 = weaponImgUrl ? await loadOptimizedBase64(weaponImgUrl, 320, { fit: 'inside' }) : ''

        const sprites = c.image?.sprites || []
        const spriteML = sprites.find(s => /memorial|lobby/i.test(s))
        const bgUrl = c.image?.memorial_lobby
            || spriteML
            || c.image?.artwork
            || c.image?.profile_image
            || ''
        const bgBase64 = await loadBgBase64(bgUrl)

        const jpName = c.full_name_jp || ''

        const calc = c.stats?.calc || null

        const affRanks = Array.isArray(c.affection_rank?.ranks) ? c.affection_rank.ranks : []
        const affPayload = affRanks
            .map(r => [r.level, r.bonus || {}])
            .sort((a, b) => a[0] - b[0])
        const affMax = c.affection_rank?.max_level
            || (affRanks.length ? affRanks[affRanks.length - 1].level : 50)
        const affMin = affPayload.length ? affPayload[0][0] : 1
        const affectionList = !affPayload.length && Array.isArray(c.stats?.affection_rank_50)
            ? c.stats.affection_rank_50
            : []

        let uniqueName = c.unique_gear?.name || ''
        if (!uniqueName) {
            outer: for (const starObj of Object.values(c.stats || {})) {
                if (!Array.isArray(starObj?.level)) continue
                for (const item of starObj.level) {
                    if (item.gear_4?.name && item.gear_4.name !== 'None') { uniqueName = item.gear_4.name; break outer }
                }
            }
        }
        if (!uniqueName) uniqueName = 'Unique Gear'

        const skillsRaw = c.skills || {}
        const skillsData = []

        if (skillsRaw.ex) {
            const names = parseSkillName(skillsRaw.ex.name)
            skillsData.push({
                type: 'EX Skill',
                cost: skillsRaw.ex.cost || null,
                en: names.en,
                jp: names.jp,
                levels: cleanSkillLevels(skillsRaw.ex.levels)
            })
        }
        if (skillsRaw.normal) {
            const nArr = Array.isArray(skillsRaw.normal) ? skillsRaw.normal : [skillsRaw.normal]
            nArr.forEach((s) => {
                const names = parseSkillName(s.name)
                skillsData.push({
                    type: 'Normal Skill',
                    en: names.en,
                    jp: names.jp,
                    levels: cleanSkillLevels(s.levels)
                })
            })
        }
        if (skillsRaw.passive) {
            const pArr = Array.isArray(skillsRaw.passive) ? skillsRaw.passive : [skillsRaw.passive]
            pArr.forEach((s) => {
                const names = parseSkillName(s.name)
                skillsData.push({
                    type: 'Passive Skill',
                    en: names.en,
                    jp: names.jp,
                    levels: cleanSkillLevels(s.levels)
                })
            })
        }
        if (skillsRaw.sub) {
            const sArr = Array.isArray(skillsRaw.sub) ? skillsRaw.sub : [skillsRaw.sub]
            sArr.forEach((s) => {
                const names = parseSkillName(s.name)
                skillsData.push({
                    type: 'Sub Skill',
                    en: names.en,
                    jp: names.jp,
                    levels: cleanSkillLevels(s.levels)
                })
            })
        }

        const uw = c.unique_weapon || null

        const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${escapeHtml(c.name)}</title>
  <style>
:root {
  --bg: #f8fafc;
  --card: #ffffff;
  --text: #0f172a;
  --muted: #64748b;
  --light-muted: #94a3b8;
  --primary: #2563eb;
  --border: #e2e8f0;
  --badge-bg: #eff6ff;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 100%;
  min-height: 100%;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.wrapper {
  width: 100%;
  min-height: max(100vh, 3000px);
  display: flex;
  flex-direction: column;
  animation: fadeIn 0.35s ease-out;
}
@keyframes fadeIn {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}
.hero {
  position: relative;
  width: 100%;
  padding: 34px 16px 26px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  overflow: hidden;
  color: #0f172a;
  background: #ffffff;
}
.hero-bg {
  position: absolute;
  inset: -4px;
  background-color: #dbe4f0;
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  filter: blur(2px);
  transform: scale(1.05);
  z-index: 0;
}
.hero-overlay {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(255,255,255,0.30) 0%, rgba(255,255,255,0.68) 55%, rgba(255,255,255,0.92) 100%);
  z-index: 1;
}
.hero-content {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.avatar {
  width: 110px;
  height: 110px;
  aspect-ratio: 1 / 1;
  border-radius: 50%;
  border: 4px solid #ffffff;
  box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.25);
  background: #ffffff;
  object-fit: cover;
  display: block;
  margin-bottom: 12px;
}
.name-main {
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -0.3px;
}
.name-jp {
  font-size: 13px;
  color: #475569;
  font-weight: 500;
  margin-top: 4px;
}
.content {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.card {
  background: var(--card);
  border-radius: 16px;
  padding: 18px;
  border: 1px solid var(--border);
  box-shadow: 0 4px 12px -2px rgba(15, 23, 42, 0.04);
}
.card-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--primary);
  margin-bottom: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  letter-spacing: 0.2px;
}
.icon-svg {
  width: 16px;
  height: 16px;
  stroke: var(--primary);
  stroke-width: 2;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 9px 0;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
}
.row:last-child { border-bottom: none; }
.lbl { color: var(--muted); }
.val { font-weight: 600; text-align: right; color: var(--text); }

.controls-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  margin-bottom: 10px;
}
.gear-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  margin-bottom: 10px;
}
.c-select-wrap {
  position: relative;
  user-select: none;
  min-width: 0;
}
.c-label {
  font-size: 10px;
  font-weight: 700;
  color: var(--muted);
  text-transform: uppercase;
  margin-bottom: 4px;
  display: block;
}
.c-trigger {
  background: #f8fafc;
  border: 1px solid var(--border);
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  display: flex;
  justify-content: space-between;
  align-items: center;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  gap: 6px;
}
.c-trigger > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.c-input {
  width: 100%;
  background: #f8fafc;
  border: 1px solid var(--border);
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  outline: none;
}
.c-input:focus { border-color: var(--primary); }
.lvl-note {
  font-size: 9px;
  color: var(--light-muted);
  font-weight: 500;
  margin-top: 3px;
  display: block;
  min-height: 11px;
}
.c-menu {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 10px 25px -5px rgba(0,0,0,0.15);
  z-index: 50;
  display: none;
  padding: 6px;
  margin-top: 4px;
  max-height: 190px;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-y;
}
.c-menu.is-active { display: block; }
.c-search {
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  font-size: 11px;
  outline: none;
  margin-bottom: 4px;
  background: #f8fafc;
}
.c-opt {
  padding: 6px 8px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 6px;
  cursor: pointer;
  color: var(--text);
}
.c-opt:hover, .c-opt.selected {
  background: var(--badge-bg);
  color: var(--primary);
}

.skill-block {
  background: #f8fafc;
  border: 1px solid var(--border);
  border-radius: 12px;
  margin-bottom: 10px;
  overflow: hidden;
}
.skill-block:last-child { margin-bottom: 0; }
.skill-header {
  padding: 12px;
  cursor: pointer;
  user-select: none;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}
.skill-header:hover { background: #f1f5f9; }
.skill-name-en {
  font-size: 13px;
  font-weight: 700;
  color: #1e293b;
  line-height: 1.3;
}
.skill-name-jp {
  font-size: 11px;
  color: #94a3b8;
  font-weight: 500;
  margin-top: 2px;
}
.skill-tag {
  font-size: 10px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--badge-bg);
  color: var(--primary);
  white-space: nowrap;
}
.skill-toggle-hint {
  padding: 0 12px 10px;
  font-size: 11px;
  color: var(--muted);
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}
.skill-table-wrap {
  display: none;
  padding: 0 12px 12px;
  border-top: 1px solid var(--border);
  animation: slideDown 0.2s ease-out;
}
@keyframes slideDown {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}
.skill-table-wrap.is-open { display: block; }
.level-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  margin-top: 10px;
}
.level-table th {
  width: 52px;
  padding: 6px 4px;
  text-align: center;
  background: #e2e8f0;
  color: #334155;
  font-weight: 700;
  border: 1px solid var(--border);
  vertical-align: top;
}
.level-table td {
  padding: 6px 8px;
  color: #334155;
  line-height: 1.45;
  border: 1px solid var(--border);
  background: #ffffff;
}

.weapon-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}
.weapon-img {
  max-width: 220px;
  max-height: 260px;
  height: auto;
  object-fit: contain;
  margin-bottom: 12px;
  filter: drop-shadow(0 4px 6px rgba(0,0,0,0.15));
}
  </style>
</head>
<body>
  <div class="wrapper">
<!-- Hero Header with 2px Memorial Lobby Background Blur -->
<div class="hero">
  <div class="hero-bg" style="background-image:url('${bgBase64 || bgUrl}')"></div>
  <div class="hero-overlay"></div>
  <div class="hero-content">
    <img src="${avatarBase64 || avatarUrl || 'https://bluearchive.wiki/favicon.ico'}" class="avatar" alt="${escapeHtml(c.name)}" onerror="this.onerror=null; this.src='https://bluearchive.wiki/favicon.ico';" />
    <div class="name-main">${escapeHtml(c.name)}</div>
    ${jpName ? `<div class="name-jp">${escapeHtml(jpName)}</div>` : ''}
  </div>
</div>

<div class="content">
  <!-- Student Information (Termasuk School) -->
  <div class="card">
    <div class="card-title">
      <svg class="icon-svg" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
      Student Information
    </div>
    <div class="row"><span class="lbl">School</span><span class="val">${escapeHtml(c.school || '-')}</span></div>
    <div class="row"><span class="lbl">Role</span><span class="val">${escapeHtml(c.role || '-')} (${escapeHtml(c.combat_class || '-')})</span></div>
    <div class="row"><span class="lbl">Position</span><span class="val">${escapeHtml(c.position || '-')}</span></div>
    <div class="row"><span class="lbl">Attack Type</span><span class="val">${escapeHtml(c.attack_type || '-')}</span></div>
    <div class="row"><span class="lbl">Armor Type</span><span class="val">${escapeHtml(c.armor_type || '-')}</span></div>
    <div class="row"><span class="lbl">Weapon Type</span><span class="val">${escapeHtml(c.weapon || '-')}</span></div>
    <div class="row"><span class="lbl">Age & Birthday</span><span class="val">${escapeHtml(c.age || '-')} — ${escapeHtml(c.birthday || '-')}</span></div>
    <div class="row"><span class="lbl">Height</span><span class="val">${escapeHtml(c.height || '-')}</span></div>
    <div class="row"><span class="lbl">Voice Actor (CV)</span><span class="val">${escapeHtml(c.voice || '-')}</span></div>
  </div>

  <!-- Combat Stats & 4 Equipment Slots with Custom Searchable Dropdowns -->
  <div class="card">
    <div class="card-title">
      <svg class="icon-svg" viewBox="0 0 24 24"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>
      Combat Stats & Gear
    </div>

    <div class="controls-grid">
      <!-- Star Dropdown (di kiri) -->
      <div class="c-select-wrap" id="wrap-star">
        <span class="c-label">Star</span>
        <div class="c-trigger" onclick="toggleDropdown('star')"><span id="txt-star">-</span> <small>▼</small></div>
        <div class="c-menu" id="menu-star">
          <input type="text" class="c-search" placeholder="Cari..." oninput="filterDropdown('star', this.value)">
          <div id="opts-star"></div>
        </div>
      </div>

      <!-- Level = input keyboard (bukan dropdown, bebas 1-90) -->
      <div class="c-select-wrap">
        <span class="c-label">Level (1-90)</span>
        <input type="text" class="c-input" id="inp-level" inputmode="numeric" pattern="[0-9]*" maxlength="2"
          autocomplete="off" value="1"
          oninput="onLevelInput(this.value)" onchange="onLevelChange(this)">
        <span class="lvl-note" id="lvl-note"></span>
      </div>
    </div>

    <!-- 4 Gear Dropdowns (di bawah star + level) -->
    <div class="c-label" style="margin-bottom: 6px;">Equipment Slots (4 Gear)</div>
    <div class="gear-grid">
      <div class="c-select-wrap" id="wrap-g1">
        <span class="c-label">Gear 1</span>
        <div class="c-trigger" onclick="toggleDropdown('g1')"><span id="txt-g1">-</span> <small>▼</small></div>
        <div class="c-menu" id="menu-g1">
          <input type="text" class="c-search" placeholder="Cari..." oninput="filterDropdown('g1', this.value)">
          <div id="opts-g1"></div>
        </div>
      </div>
      <div class="c-select-wrap" id="wrap-g2">
        <span class="c-label">Gear 2</span>
        <div class="c-trigger" onclick="toggleDropdown('g2')"><span id="txt-g2">-</span> <small>▼</small></div>
        <div class="c-menu" id="menu-g2">
          <input type="text" class="c-search" placeholder="Cari..." oninput="filterDropdown('g2', this.value)">
          <div id="opts-g2"></div>
        </div>
      </div>
      <div class="c-select-wrap" id="wrap-g3">
        <span class="c-label">Gear 3</span>
        <div class="c-trigger" onclick="toggleDropdown('g3')"><span id="txt-g3">-</span> <small>▼</small></div>
        <div class="c-menu" id="menu-g3">
          <input type="text" class="c-search" placeholder="Cari..." oninput="filterDropdown('g3', this.value)">
          <div id="opts-g3"></div>
        </div>
      </div>
      <div class="c-select-wrap" id="wrap-g4">
        <span class="c-label">Unique Gear</span>
        <div class="c-trigger" onclick="toggleDropdown('g4')"><span id="txt-g4">-</span> <small>▼</small></div>
        <div class="c-menu" id="menu-g4">
          <input type="text" class="c-search" placeholder="Cari..." oninput="filterDropdown('g4', this.value)">
          <div id="opts-g4"></div>
        </div>
      </div>
    </div>

    <!-- Nama gear per slot (ikut tier yang dipilih) -->
    <div class="row"><span class="lbl">Gear 1</span><span class="val" id="gn-1">-</span></div>
    <div class="row"><span class="lbl">Gear 2</span><span class="val" id="gn-2">-</span></div>
    <div class="row"><span class="lbl">Gear 3</span><span class="val" id="gn-3">-</span></div>
    <div class="row"><span class="lbl">Unique Gear</span><span class="val" id="gn-4">-</span></div>

    <div class="row"><span class="lbl">Max HP</span><span class="val" id="st-hp">-</span></div>
    <div class="row"><span class="lbl">Attack</span><span class="val" id="st-atk">-</span></div>
    <div class="row"><span class="lbl">Defense</span><span class="val" id="st-def">-</span></div>
    <div class="row"><span class="lbl">Healing</span><span class="val" id="st-heal">-</span></div>
    <div class="row"><span class="lbl">Crit Rate / Crit Damage</span><span class="val" id="st-crit">-</span></div>
  </div>

  ${affPayload.length ? `
  <!-- Affection Bonus dengan input level -->
  <div class="card">
    <div class="card-title">
      <svg class="icon-svg" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>
      Affection Bonus
    </div>
    <div class="c-select-wrap" style="margin-bottom: 8px;">
      <span class="c-label">Affection Level (${affMin}-${affMax})</span>
      <input type="text" class="c-input" id="inp-aff" inputmode="numeric" pattern="[0-9]*" maxlength="2"
        autocomplete="off" value="${affMax}"
        oninput="onAffInput(this.value)" onchange="onAffChange(this)">
      <span class="lvl-note" id="aff-note">Bonus kumulatif s/d level terpilih (termasuk di stats atas)</span>
    </div>
    <div class="row"><span class="lbl">Attack</span><span class="val" id="aff-atk" style="color:var(--primary);">-</span></div>
    <div class="row"><span class="lbl">Defense</span><span class="val" id="aff-def" style="color:var(--primary);">-</span></div>
    <div class="row"><span class="lbl">Max HP</span><span class="val" id="aff-hp" style="color:var(--primary);">-</span></div>
    <div class="row"><span class="lbl">Healing</span><span class="val" id="aff-heal" style="color:var(--primary);">-</span></div>
    <div class="row"><span class="lbl">Level</span><span class="val" id="aff-lv">-</span></div>
  </div>` : affectionList.length ? `
  <!-- Affection Rank 50 Bonus (fallback lama) -->
  <div class="card">
    <div class="card-title">
      <svg class="icon-svg" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>
      Affection Rank 50 Bonus
    </div>
    ${affectionList.map(a => `
    <div class="row"><span class="lbl">${escapeHtml(a.type || 'Bonus')}</span><span class="val" style="color:var(--primary); font-size:12px;">${escapeHtml(a.value || '-')}</span></div>
    `).join('')}
  </div>` : ''}

  <!-- Tactical Skills with Header-Only Toggle -->
  <div class="card">
    <div class="card-title">
      <svg class="icon-svg" viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>
      Tactical Skills
    </div>
    <div style="font-size: 11px; color: var(--muted); margin-bottom: 10px;">Ketuk header skill untuk membuka / menutup tabel level.</div>

    ${skillsData.map((s, idx) => `
    <div class="skill-block">
      <div class="skill-header" onclick="toggleSkill(${idx})">
        <div>
          <div class="skill-name-en">${escapeHtml(s.en)}</div>
          ${s.jp ? `<div class="skill-name-jp">${escapeHtml(s.jp)}</div>` : ''}
        </div>
        <span class="skill-tag">${escapeHtml(s.type)}${s.cost ? ` — Cost ${escapeHtml(s.cost)}` : ''}</span>
      </div>
      <div class="skill-toggle-hint" onclick="toggleSkill(${idx})" id="hint-${idx}">
        <svg style="width:12px;height:12px;stroke:currentColor;fill:none;stroke-width:2;" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>
        Lihat level info
      </div>
      <div class="skill-table-wrap" id="wrap-${idx}" onclick="event.stopPropagation()">
        <table class="level-table">
          ${Object.entries(s.levels).map(([lv, desc]) => `
          <tr>
            <th>${escapeHtml(lv)}</th>
            <td>${escapeHtml(desc)}</td>
          </tr>
          `).join('')}
        </table>
      </div>
    </div>
    `).join('')}
  </div>

  ${uw?.name ? `
  <!-- Unique Weapon with Weapon Image -->
  <div class="card">
    <div class="card-title">
      <svg class="icon-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><line x1="22" y1="12" x2="18" y2="12"></line><line x1="6" y1="12" x2="2" y2="12"></line><line x1="12" y1="6" x2="12" y2="2"></line><line x1="12" y1="22" x2="12" y2="18"></line></svg>
      Unique Weapon
    </div>
    <div class="weapon-card">
      ${weaponBase64 || weaponImgUrl ? `<img class="weapon-img" src="${weaponBase64 || weaponImgUrl}" alt="${escapeHtml(uw.name)}" onerror="this.style.display='none'" />` : ''}
      <div style="font-size: 14px; font-weight: 700; color: #1e293b; margin-bottom: 6px;">${escapeHtml(uw.name)}</div>
      <div style="font-size: 12px; color: var(--muted); line-height: 1.5; text-align: left; width: 100%;">${escapeHtml(uw.description || '-')}</div>
    </div>
  </div>` : ''}
</div>
  </div>

  <script>
const CALC = ${JSON.stringify(calc)};
const EQUIP = ${JSON.stringify(equipment_stats)};
const EQNAMES = ${JSON.stringify(equipment_names)};
const RARBONUS = ${JSON.stringify(rarity_bonus)};
const WEPPRESET = ${JSON.stringify(weapon_level_preset)};
const AFF = ${JSON.stringify(affPayload)};
const AFF_MAX = ${affMax};
const AFF_MIN = ${affMin};
const UNIQUE_NAME = ${JSON.stringify(uniqueName)};

let curStarIdx = 2;
let typedLevel = 1;
let curG = [0, 0, 0];
let curG4 = 0;
let curAffLv = AFF_MAX;

const GEAR_IDS = ['g1', 'g2', 'g3', 'g4'];
const TIERS = [0,1,2,3,4,5,6,7,8,9,10];
const tierLabel = (t) => (t === 0 ? 'Base' : 'T' + t);

function calcStat(level, rarity, statName, v1, v100) {
  const bonus = (RARBONUS[statName] && RARBONUS[statName][rarity]) || 0;
  return Math.ceil(
    Math.round(v1 + (v100 - v1) * (Math.round(((level - 1) / 99) * 10000) / 10000)) *
    ((10000 + bonus) / 10000)
  );
}
function calcWep(level, pair) {
  const [v1, v100] = pair;
  return Math.ceil(v1 + (v100 - v1) * (Math.round(((level - 1) / 99) * 10000) / 10000));
}
function totalStat(level, rarity, statName, v1, v100, pct, flat) {
  let s = calcStat(level, rarity, statName, v1, v100);
  s = (s + flat) * (1 + pct / 100);
  return Math.ceil(s);
}
function addBonus(v, pct, flat) { return Math.ceil((v + flat) * (1 + pct / 100)); }

function affCum(lv) {
  const out = { attack: 0, defense: 0, hp: 0, healing: 0 };
  for (const [l, bonus] of AFF) {
    if (l > lv) break;
    for (const k of Object.keys(out)) if (bonus[k]) out[k] += bonus[k];
  }
  return out;
}

function computeValues(level, si, gTiers, g4on, affLv) {
  const s = CALC.stars[si];
  const wepLevel = WEPPRESET[s.weaponRarity] || 50;
  const wb = {
    attack: s.weaponRarity > 0 ? calcWep(wepLevel, s.wep.attack) : 0,
    defense: s.weaponRarity > 0 ? calcWep(wepLevel, s.wep.defense) : 0,
    hp: s.weaponRarity > 0 ? calcWep(wepLevel, s.wep.hp) : 0,
    healing: s.weaponRarity > 0 ? calcWep(wepLevel, s.wep.healing) : 0,
  };
  const eq = {};
  const add = (k, v) => { eq[k] = (eq[k] || 0) + v; };
  CALC.slots.forEach((slot, i) => {
    const t = gTiers[i] || 0;
    if (t > 0 && EQUIP[slot]) {
      for (const param of Object.keys(EQUIP[slot])) {
        const vals = EQUIP[slot][param];
        if (vals[t]) add(param, vals[t]);
      }
    }
  });
  if (g4on && CALC.gear4) add(String(CALC.gear4.key).toLowerCase(), CALC.gear4.val);
  const aff = affCum(affLv);
  const B = s.base, F = s.flat, R = s.charRarity;
  return {
    hp: totalStat(level, R, 'hp', B.hp[0], B.hp[1], eq['hp%'] || 0, (eq.hp || 0) + wb.hp + (aff.hp || 0)),
    attack: totalStat(level, R, 'attack', B.attack[0], B.attack[1], eq['attack%'] || 0, (eq.attack || 0) + wb.attack + (aff.attack || 0)),
    defense: totalStat(level, R, 'defense', B.defense[0], B.defense[1], eq['defense%'] || 0, (eq.defense || 0) + wb.defense + (aff.defense || 0)),
    healing: totalStat(level, R, 'healing', B.healing[0], B.healing[1], eq['healing%'] || 0, (eq.healing || 0) + wb.healing + (aff.healing || 0)),
    crit_rate: addBonus(F.critical_rate, eq['crit_rate%'] || 0, eq.crit_rate || 0),
    critical_damage: addBonus(F.critical_damage, eq['crit_damage%'] || 0, eq.crit_damage || 0),
  };
}

function enableMenuScroll(el) {
  let lastY = 0;
  el.addEventListener('touchstart', (e) => { lastY = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    const y = e.touches[0].clientY;
    const dy = lastY - y;
    lastY = y;
    const max = el.scrollHeight - el.clientHeight;
    if (max > 0) {
      const next = Math.min(max, Math.max(0, el.scrollTop + dy));
      if (next !== el.scrollTop) el.scrollTop = next;
    }
    e.preventDefault();
  }, { passive: false });
}

function initCustomDropdowns() {
  if (!CALC || !CALC.stars || !CALC.stars.length) return;
  curStarIdx = Math.min(curStarIdx, CALC.stars.length - 1);
  populateStars();
  populateGearMenus();
  const inp = document.getElementById('inp-level');
  if (inp) inp.value = String(typedLevel);
  renderStats();
  if (AFF.length) renderAffection(curAffLv);
  document.querySelectorAll('.c-menu').forEach(enableMenuScroll);
}

function populateStars() {
  const opts = document.getElementById('opts-star');
  opts.innerHTML = '';
  CALC.stars.forEach((s, i) => {
    const d = document.createElement('div');
    d.className = 'c-opt' + (i === curStarIdx ? ' selected' : '');
    d.textContent = (i + 1) + '★';
    d.onclick = () => { selectStar(i); closeAllDropdowns(); };
    opts.appendChild(d);
  });
}

function selectStar(i) {
  curStarIdx = i;
  document.getElementById('txt-star').textContent = (i + 1) + '★';
  renderStats();
}

function onLevelInput(v) {
  const digits = String(v).replace(/[^0-9]/g, '');
  const inp = document.getElementById('inp-level');
  if (digits !== String(v)) inp.value = digits;
  if (!digits) return;
  typedLevel = Math.min(90, Math.max(1, parseInt(digits, 10)));
  document.getElementById('lvl-note').textContent = '';
  renderStats();
}

function onLevelChange(inp) {
  if (!String(inp.value).trim() || isNaN(parseInt(inp.value, 10))) {
    inp.value = String(typedLevel);
  }
}

function populateGearMenus() {
  GEAR_IDS.forEach((id, gi) => {
    const opts = document.getElementById('opts-' + id);
    if (!opts) return;
    opts.innerHTML = '';
    const list = id === 'g4' ? [0, 1] : TIERS;
    const cur = id === 'g4' ? curG4 : curG[gi];
    list.forEach(t => {
      const d = document.createElement('div');
      d.className = 'c-opt' + (t === cur ? ' selected' : '');
      d.textContent = id === 'g4' ? (t === 0 ? 'Base' : 'T1 (aktif)') : tierLabel(t);
      d.onclick = () => { selectGear(id, t); closeAllDropdowns(); };
      opts.appendChild(d);
    });
  });
}

function selectGear(id, t) {
  if (id === 'g4') curG4 = t;
  else curG[GEAR_IDS.indexOf(id)] = t;
  populateGearMenus();
  renderStats();
}

function gearName(i, t) {
  if (t <= 0) return '-';
  const slot = CALC.slots[i];
  const names = EQNAMES[slot];
  return (names && names[t]) ? (names[t] + ' (T' + t + ')') : ('T' + t);
}

function renderStats() {
  const set = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  const v = computeValues(typedLevel, curStarIdx, curG, curG4, curAffLv);
  set('st-hp', Number(v.hp).toLocaleString());
  set('st-atk', Number(v.attack).toLocaleString());
  set('st-def', Number(v.defense).toLocaleString());
  set('st-heal', Number(v.healing).toLocaleString());
  set('st-crit', v.crit_rate + ' / ' + v.critical_damage + '%');

  set('gn-1', gearName(0, curG[0]));
  set('gn-2', gearName(1, curG[1]));
  set('gn-3', gearName(2, curG[2]));
  set('gn-4', curG4 ? (UNIQUE_NAME + ' (T1)') : '-');

  set('txt-g1', tierLabel(curG[0]));
  set('txt-g2', tierLabel(curG[1]));
  set('txt-g3', tierLabel(curG[2]));
  set('txt-g4', curG4 ? 'T1 (aktif)' : 'Base');
}

function renderAffection(lv) {
  if (!AFF.length) return;
  const n = Math.min(AFF_MAX, Math.max(AFF_MIN, lv));
  curAffLv = n;
  const cum = affCum(n);
  const set = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  set('aff-atk', '+' + Number(cum.attack).toLocaleString());
  set('aff-def', '+' + Number(cum.defense).toLocaleString());
  set('aff-hp', '+' + Number(cum.hp).toLocaleString());
  set('aff-heal', '+' + Number(cum.healing).toLocaleString());
  set('aff-lv', 'Lv ' + n);
  renderStats();
}

function onAffInput(v) {
  const digits = String(v).replace(/[^0-9]/g, '');
  const inp = document.getElementById('inp-aff');
  if (digits !== String(v)) inp.value = digits;
  if (!digits) return;
  renderAffection(parseInt(digits, 10));
}

function onAffChange(inp) {
  const n = parseInt(inp.value, 10);
  if (isNaN(n)) { inp.value = String(curAffLv); return; }
  inp.value = String(curAffLv);
}

function toggleDropdown(id) {
  const menu = document.getElementById('menu-' + id);
  if (!menu) return;
  const isOpen = menu.classList.contains('is-active');
  closeAllDropdowns();
  if (!isOpen) {
    menu.classList.add('is-active');
    const inp = menu.querySelector('input');
    if (inp) { inp.value = ''; filterDropdown(id, ''); inp.focus(); }
  }
}

function filterDropdown(id, q) {
  const box = document.getElementById('opts-' + id);
  if (!box) return;
  const opts = box.children;
  for (const opt of opts) {
    const txt = opt.textContent.toLowerCase();
    opt.style.display = txt.includes(q.toLowerCase()) ? 'block' : 'none';
  }
}

function closeAllDropdowns() {
  document.querySelectorAll('.c-menu').forEach(m => m.classList.remove('is-active'));
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.c-select-wrap')) closeAllDropdowns();
});

function toggleSkill(idx) {
  const wrap = document.getElementById('wrap-' + idx);
  const hint = document.getElementById('hint-' + idx);
  if (!wrap) return;
  const isOpen = wrap.classList.toggle('is-open');
  if (hint) {
    hint.innerHTML = isOpen
      ? '<svg style=\"width:12px;height:12px;stroke:currentColor;fill:none;stroke-width:2;\" viewBox=\"0 0 24 24\"><polyline points=\"18 15 12 9 6 15\"></polyline></svg> Tutup level info'
      : '<svg style=\"width:12px;height:12px;stroke:currentColor;fill:none;stroke-width:2;\" viewBox=\"0 0 24 24\"><polyline points=\"6 9 12 15 18 9\"></polyline></svg> Lihat level info';
  }
}

initCustomDropdowns();
  </script>
</body>
</html>`.trim()

        rich.addNative(c.name, html, {
            tabHeader: 'Profile & Skills',
            height: 'full',
            fullscreen: true,
            url: 'https://bluearchive.wiki',
            trustedSources: ['bluearchive.wiki', 'nixel.dev']
        })

        await rich.send(msg.from, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('bachar', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'bachar', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['bachar'],
        Alias: ['bacharacter', 'bluearchivechar', 'bachara'],
        Category: ['info'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 \ud835\udd47\ud835\udd52\ud835\udd54\ud835\udd57\ud835\udd52\ud835\udd63',
            '',
            '\u2753 Gunakan ;;bachar Untuk Menampilkan Kartu Profil Dan Skill',
            '\ud83d\udd17 Sertakan URL Atau Reply Pesan Untuk Mengisi Datanya'
        ],
        proses: ['\u23f3 Sedang Menyiapkan Kartu, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
