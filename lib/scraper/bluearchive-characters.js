/**
 * Name: bluearchive-characters
 * Creator: azén
 * Description: Search & full info scraper for Blue Archive characters from bluearchive.wiki (including 3D models & comprehensive stats matrix)
 * Date: 07-11-2026
 * Library: cheerio, node:fetch
 * Node: v22.23.3
 **/

import * as cheerio from 'cheerio';
import { execFileSync } from 'node:child_process';

const BASE_URL = 'https://bluearchive.wiki';
const CHARACTERS_URL = `${BASE_URL}/wiki/Characters`;
const MODEL_CDN = 'https://cdn.jsdelivr.net/gh/lihaohong6/BlueArchiveModels@main/';

const HTTP_STATUS = {
  200: 'OK',
  301: 'Moved Permanently',
  302: 'Found',
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// Reverse-engineered wiki calculation tables
export const equipment_names = {
  hat: {
    1: 'Plain Baseball Cap',
    2: 'Knitted Wool Hat',
    3: 'Big Brother Fedora',
    4: 'Ribbon Beret',
    5: 'Bulletproof Helmet',
    6: 'Frilly Mini Hat',
    7: 'Bucket Hat',
    8: 'Leaf-feathered Fedora',
    9: 'Sailor Hat',
    10: 'Gaming Helmet',
  },
  gloves: {
    1: 'Sports Gloves',
    2: 'Knitted Mittens',
    3: 'Peroro Oven Mitts',
    4: 'Leather Gloves',
    5: 'Tactical Gloves',
    6: 'Lace Gloves',
    7: 'Arm Cover',
    8: 'Pearl Yarn Gloves',
    9: 'Sailing Gloves',
    10: 'Super Gloves',
  },
  shoes: {
    1: 'Pink Sneakers',
    2: 'Mouton Boots',
    3: 'Pinky-Paca Slippers',
    4: 'Antique Enamel Loafers',
    5: 'Tactical Boots',
    6: 'Heeled Pumps',
    7: 'Casual Sneakers',
    8: 'Waterproof Hiking Boots',
    9: 'Aqua Sandals',
    10: 'Gaming Slippers',
  },
  bag: {
    1: 'Waterproof Sports Bag',
    2: 'Insulated Messenger Bag',
    3: 'Peroro Backpack',
    4: 'Navy School Bag',
    5: 'Tactical Satchel',
    6: 'Devil Wing Tote Bag',
    7: 'Street Bag',
    8: 'Butterfly Shoulder Bag',
    9: 'Sling Dry Bag',
    10: 'Metal Case',
  },
  badge: {
    1: 'Serval Metal Badge',
    2: 'Manaslu Felt Badge',
    3: 'Angry Adelie Button',
    4: 'Veronica Embroidered Badge',
    5: 'Kazeyama Patch',
    6: 'Coco Devil Silver Badge',
    7: 'Street Badge',
    8: 'Lorelei Badge',
    9: 'Harpyia Flexible Badge',
    10: 'Coin Badge',
  },
  hairpin: {
    1: 'Tennis Headband',
    2: 'Scrunchie',
    3: 'Momo Hairpin',
    4: 'Winged Hairpin',
    5: 'Multi-Purpose Hairpin',
    6: 'Bat Hairpin',
    7: 'Calligraphy Hairpin',
    8: 'Leaf Hairpin',
    9: 'Anchor Hairpin',
    10: 'EMP Blocking Hairpin',
  },
  charm: {
    1: 'Traffic Safety Amulet',
    2: 'Heat Pack',
    3: 'Peroro Feather',
    4: 'Cross',
    5: 'Camo Daruma',
    6: 'Cursed Doll',
    7: 'Pocket Deodorant',
    8: 'Dream Catcher',
    9: 'Shark Tooth Amulet',
    10: 'Keycap Toy',
  },
  watch: {
    1: 'Waterproof Digital Watch',
    2: 'Leather Wristwatch',
    3: 'Wavecat Wristwatch',
    4: 'Antique Pocket Watch',
    5: 'Dustproof Wristwatch',
    6: 'Gothic Wristwatch',
    7: 'Street Fashion Wristwatch',
    8: 'Lorelei Watch',
    9: 'Diving Watch',
    10: 'Screen Watch',
  },
  necklace: {
    1: 'Bluetooth Necklace',
    2: 'Snowflake Pendant',
    3: 'Nikolai Locket',
    4: 'Cross Choker',
    5: 'Dog Tag',
    6: 'Punk Choker',
    7: 'Chain Necklace',
    8: 'Green Leaf Necklace',
    9: 'Octopus Holder',
    10: 'Memory Necklace',
  },
};

export const rarity_bonus = {
  attack: [0, 0, 1000, 2200, 3600, 5300],
  defense: [0, 0, 0, 0, 0, 0],
  healing: [0, 0, 750, 1750, 2950, 4450],
  hp: [0, 0, 500, 1200, 2100, 3500],
};

export const weapon_level_preset = { 1: 30, 2: 40, 3: 50, 4: 60, 5: 70 };

export const equipment_stats = {
  hat: {
    'attack%': [0, 8, 13, 18, 25, 30, 35, 40, 45, 48, 50],
    crit_damage: [0, 0, 0, 0, 800, 1200, 1600, 1800, 2000, 2000, 2000],
  },
  gloves: {
    'attack%': [0, 6.4, 10.4, 14.4, 20, 25, 30, 35, 40, 46, 50],
    crit_rate: [0, 0, 0, 0, 70, 200, 300, 350, 370, 450, 500],
    accuracy: [0, 0, 0, 0, 0, 0, 30, 200, 220, 220, 220],
  },
  shoes: {
    'attack%': [0, 4, 6.5, 9, 12.5, 20, 25, 30, 35, 42, 46],
    'hp%': [0, 0, 0, 0, 6, 9, 12, 13.5, 15, 17.5, 20],
  },
  bag: {
    hp: [0, 600, 975, 1350, 1875, 3500, 5500, 7500, 9500, 12000, 14000],
    defense: [0, 0, 0, 0, 1000, 1100, 1200, 1300, 1400, 1600, 1700],
    'hp%': [0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 5],
  },
  badge: {
    hp: [0, 800, 1300, 1800, 2500, 4500, 6500, 9500, 12000, 14000, 16000],
    healing_inc: [0, 0, 0, 0, 1000, 2000, 3000, 3200, 3400, 3500, 3500],
    'hp%': [0, 0, 0, 0, 0, 10, 18, 22, 24, 25, 25],
    evasion: [0, 0, 0, 0, 0, 0, 0, 400, 450, 450, 450],
  },
  hairpin: {
    hp: [0, 400, 650, 950, 1250, 3000, 4500, 6500, 8500, 11000, 13000],
    'cc_res%': [0, 0, 0, 0, 10, 20, 24, 28, 32, 34, 36],
    crit_rate: [0, 0, 0, 0, 0, 0, 0, 0, 0, 150, 150],
  },
  charm: {
    crit_res: [0, 80, 130, 180, 250, 280, 320, 360, 380, 400, 420],
    critdamage_res: [0, 0, 0, 0, 1000, 1500, 1800, 2100, 2400, 2700, 3000],
    crit_rate: [0, 0, 0, 0, 0, 120, 150, 180, 200, 250, 300],
  },
  watch: {
    crit_rate: [0, 80, 130, 180, 250, 280, 320, 360, 400, 440, 480],
    crit_damage: [0, 0, 0, 0, 1000, 1500, 1800, 2100, 2400, 2500, 2600],
    'hp%': [0, 0, 0, 0, 0, 5, 7, 9, 11, 13, 15],
  },
  necklace: {
    'healing%': [0, 8, 13, 18, 25, 28, 32, 35, 38, 40, 42],
    'cc_str%': [0, 8, 13, 18, 25, 28, 32, 35, 38, 38, 38],
    'attack%': [0, 0, 0, 0, 0, 4, 6, 8, 10, 14, 18],
  },
};

export function calcStat(level, rarity, statName, val1, val100) {
  const bonus = rarity_bonus[statName] ? rarity_bonus[statName][rarity] : 0;
  return Math.ceil(
    Math.round(val1 + (val100 - val1) * (Math.round(((level - 1) / 99) * 10000) / 10000)) *
      ((10000 + bonus) / 10000)
  );
}

export function calcWeaponStat(level, val1, val100) {
  return Math.ceil(val1 + (val100 - val1) * (Math.round(((level - 1) / 99) * 10000) / 10000));
}

export function totalStat(level, rarity, statName, val1, val100, bonus_percent, bonus_flat) {
  let stat_value = calcStat(level, rarity, statName, val1, val100);
  stat_value = (stat_value + bonus_flat) * (1 + bonus_percent / 100);
  return Math.ceil(stat_value);
}

export function addBonus(stat_value, bonus_percent, bonus_flat) {
  return Math.ceil((stat_value + bonus_flat) * (1 + bonus_percent / 100));
}

async function fetchHtml(url) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    const html = await res.text();
    if (res.status === 200 && !html.includes('Checking your connection')) {
      return { status: 200, html };
    }
  } catch (_) {}

  // Fallback to curl when Cloudflare blocks Node.js TLS fingerprint in proot
  try {
    const stdout = execFileSync('curl', ['-ksS', '-m', '25', '-A', UA, url], {
      encoding: 'utf8',
      maxBuffer: 15 * 1024 * 1024,
    });
    return { status: 200, html: stdout };
  } catch (err) {
    return { status: 500, html: '' };
  }
}

function normalize(str) {
  return (str || '').toLowerCase().trim();
}

function matchFilter(value, filter) {
  if (!filter) return true;
  return normalize(value).includes(normalize(filter));
}

/**
 * Generate full stats matrix across all rarity stars and milestone levels with all equipment tiers
 */
function buildStatsMatrix($) {
  const statTable = $('.character-stattable');

  const parseMinMax = (sel) => {
    const raw = statTable.find(sel).text().trim().split('/');
    return [parseInt(raw[0], 10) || 0, parseInt(raw[1], 10) || 0];
  };
  const parseSingle = (sel) => parseInt(statTable.find(sel).text().trim(), 10) || 0;

  const [atk1, atk100] = parseMinMax('.stat-attack');
  const [def1, def100] = parseMinMax('.stat-defense');
  const [hp1, hp100] = parseMinMax('.stat-hp');
  const [heal1, heal100] = parseMinMax('.stat-healing');

  const accuracy = parseSingle('.stat-accuracy');
  const evasion = parseSingle('.stat-evasion');
  const crit_rate = parseSingle('.stat-crit_rate, [class*="stat-crit_rate"]');
  const crit_damage = parseSingle('.stat-crit_damage, [class*="stat-crit_damage"]');
  const stability = parseSingle('.stat-stability');
  const firing_range = parseSingle('.stat-range');
  const cc_strength = parseSingle('.stat-cc_str, [class*="stat-cc_str"]');
  const cc_resistance = parseSingle('.stat-cc_res, [class*="stat-cc_res"]');
  const attack_speed = parseSingle('.stat-attack_speed, [class*="stat-attack_speed"]');
  const movement_speed = parseSingle('.stat-move_speed, [class*="stat-move_speed"]');
  const cost_recovery = parseSingle('.stat-regen_cost, [class*="stat-regen_cost"]');
  const ammo = statTable.find('.stat-ammo').text().trim() || null;

  // Weapon table
  const wepTable = $('.weapontable');
  const wepAtk1 = parseInt(wepTable.attr('data-attack-val1'), 10) || 0;
  const wepAtk100 = parseInt(wepTable.attr('data-attack-val100'), 10) || 0;
  const wepDef1 = parseInt(wepTable.attr('data-defense-val1'), 10) || 0;
  const wepDef100 = parseInt(wepTable.attr('data-defense-val100'), 10) || 0;
  const wepHp1 = parseInt(wepTable.attr('data-hp-val1'), 10) || 0;
  const wepHp100 = parseInt(wepTable.attr('data-hp-val100'), 10) || 0;
  const wepHeal1 = parseInt(wepTable.attr('data-healing-val1'), 10) || 0;
  const wepHeal100 = parseInt(wepTable.attr('data-healing-val100'), 10) || 0;

  // Affection bonus at rank 50
  const affection_rank_50 = [];
  const affectionBonus = { attack: 0, defense: 0, hp: 0, healing: 0 };
  $('.character-affectiontable').each((_, tbl) => {
    const $tbl = $(tbl);
    const tableBonuses = {};

    $tbl.find('.affection-data div').each((_, div) => {
      const statsAttr = $(div).attr('data-stats') || '';
      statsAttr.split(' ').forEach((part) => {
        const [stat, valStr] = part.split('+');
        if (stat && valStr) {
          const val = parseInt(valStr, 10) || 0;
          tableBonuses[stat] = (tableBonuses[stat] || 0) + val;
          const sLower = stat.toLowerCase();
          if (affectionBonus[sLower] !== undefined) {
            affectionBonus[sLower] += val;
          }
        }
      });
    });

    const bonusSummary = Object.entries(tableBonuses)
      .map(([k, v]) => `+${v} ${k}`)
      .join(', ');

    const mainStat = Object.keys(tableBonuses)[0] || 'Attack';
    affection_rank_50.push({
      type: mainStat,
      value: bonusSummary,
    });
  });

  // Equipment slots
  const eqSlots = [];
  $('.character-equipment .equipment').each((_, el) => {
    const type = $(el).attr('data-value');
    if (type) eqSlots.push(type);
  });

  const hasGear = $('.geartable').length > 0;
  const gearStatKey = $('.geartable').attr('data-stat-t1');
  const gearStatVal = parseInt($('.geartable').attr('data-stat-t1-value'), 10) || 0;
  const gearName =
    $('.geartable .gear-name-main').text().trim() ||
    $('.geartable').find('big, b, th').first().text().trim() ||
    'Unique Gear';

  function computeValues(level, charRarity, weaponRarity, tierNum, withGear = false) {
    const wepLevel = weapon_level_preset[weaponRarity] || 50;
    const weaponBonus = {
      attack: weaponRarity > 0 ? calcWeaponStat(wepLevel, wepAtk1, wepAtk100) : 0,
      defense: weaponRarity > 0 ? calcWeaponStat(wepLevel, wepDef1, wepDef100) : 0,
      hp: weaponRarity > 0 ? calcWeaponStat(wepLevel, wepHp1, wepHp100) : 0,
      healing: weaponRarity > 0 ? calcWeaponStat(wepLevel, wepHeal1, wepHeal100) : 0,
    };

    const eqBonus = {
      attack: 0,
      'attack%': 0,
      defense: 0,
      'defense%': 0,
      hp: 0,
      'hp%': 0,
      healing: 0,
      'healing%': 0,
      crit_damage: 0,
      'crit_damage%': 0,
      crit_rate: 0,
      'crit_rate%': 0,
      accuracy: 0,
      'accuracy%': 0,
      evasion: 0,
      'evasion%': 0,
      'cc_str%': 0,
      'cc_res%': 0,
    };

    if (tierNum > 0) {
      eqSlots.forEach((slotType) => {
        const table = equipment_stats[slotType];
        if (table) {
          for (const [param, vals] of Object.entries(table)) {
            if (vals[tierNum]) {
              eqBonus[param] = (eqBonus[param] || 0) + vals[tierNum];
            }
          }
        }
      });
    }

    if (withGear && hasGear && gearStatKey && gearStatVal) {
      const mapped = gearStatKey.toLowerCase();
      eqBonus[mapped] = (eqBonus[mapped] || 0) + gearStatVal;
    }

    const affAtk = affectionBonus.attack || 0;
    const affDef = affectionBonus.defense || 0;
    const affHp = affectionBonus.hp || 0;
    const affHeal = affectionBonus.healing || 0;

    return {
      attack: totalStat(
        level,
        charRarity,
        'attack',
        atk1,
        atk100,
        eqBonus['attack%'],
        eqBonus.attack + weaponBonus.attack + affAtk
      ),
      defense: totalStat(
        level,
        charRarity,
        'defense',
        def1,
        def100,
        eqBonus['defense%'],
        eqBonus.defense + weaponBonus.defense + affDef
      ),
      hp: totalStat(
        level,
        charRarity,
        'hp',
        hp1,
        hp100,
        eqBonus['hp%'],
        eqBonus.hp + weaponBonus.hp + affHp
      ),
      healing: totalStat(
        level,
        charRarity,
        'healing',
        heal1,
        heal100,
        eqBonus['healing%'],
        eqBonus.healing + weaponBonus.healing + affHeal
      ),
      accuracy: addBonus(accuracy, eqBonus['accuracy%'] || 0, eqBonus.accuracy || 0),
      evasion: addBonus(evasion, eqBonus['evasion%'] || 0, eqBonus.evasion || 0),
      critical_rate: addBonus(crit_rate, eqBonus['crit_rate%'] || 0, eqBonus.crit_rate || 0),
      critical_damage: addBonus(crit_damage, eqBonus['crit_damage%'] || 0, eqBonus.crit_damage || 0),
      stability: addBonus(stability, eqBonus['stability%'] || 0, eqBonus.stability || 0),
      firing_range,
      cc_strength: addBonus(cc_strength, eqBonus['cc_str%'] || 0, 0),
      cc_resistance: addBonus(cc_resistance, eqBonus['cc_res%'] || 0, 0),
      attack_speed,
      movement_speed,
      cost_recovery,
      ammo,
    };
  }

  const tiers = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const levels = [];
  for (let i = 1; i <= 90; i++) levels.push(i);

  const statsOut = {};

  const starConfigs = [
    { starId: 'rarity_stars_1', charRarity: 1, weaponRarity: 0 },
    { starId: 'rarity_stars_2', charRarity: 2, weaponRarity: 0 },
    { starId: 'rarity_stars_3', charRarity: 3, weaponRarity: 0 },
    { starId: 'rarity_stars_4', charRarity: 4, weaponRarity: 0 },
    { starId: 'rarity_stars_5', charRarity: 5, weaponRarity: 0 },
    { starId: 'rarity_stars_6', charRarity: 5, weaponRarity: 1 }, // 5★ + 1★ Weapon
    { starId: 'rarity_stars_7', charRarity: 5, weaponRarity: 2 }, // 5★ + 2★ Weapon
    { starId: 'rarity_stars_8', charRarity: 5, weaponRarity: 3 }, // 5★ + 3★ Weapon
    { starId: 'rarity_stars_9', charRarity: 5, weaponRarity: 4 }, // 5★ + 4★ Weapon
  ];

  for (const cfg of starConfigs) {
    const levelEntries = [];

    for (const lv of levels) {
      for (const t of tiers) {
        const gears = {};
        eqSlots.forEach((slot, idx) => {
          const gearKey = `gear_${idx + 1}`;
          const name = t === 0 ? 'None' : equipment_names[slot]?.[t] || slot;
          gears[gearKey] = {
            name,
            level: t === 0 ? 'None' : `T${t}`,
          };
        });

        if (hasGear) {
          const gearKey = `gear_${eqSlots.length + 1}`;
          gears[gearKey] = {
            name: gearName,
            level: t >= 7 ? 'T2' : 'None',
          };
        }

        const values = computeValues(lv, cfg.charRarity, cfg.weaponRarity, t, hasGear && t >= 7);

        levelEntries.push({
          lv,
          ...gears,
          values,
        });
      }
    }

    statsOut[cfg.starId] = {
      level: levelEntries,
    };
  }

  statsOut.affection_rank_50 = affection_rank_50;
  statsOut.potential_bonus = {
    attack: 0,
    hp: 0,
    healing: 0,
  };

  // Data mentah buat kalkulasi stats mixed-tier langsung di client (bachar):
  // client replica exact dari computeValues() tapi per-slot tier bisa beda-beda.
  statsOut.calc = {
    slots: eqSlots,
    gear4: hasGear && gearStatKey ? { key: gearStatKey, val: gearStatVal } : null,
    stars: starConfigs.map((cfg) => ({
      charRarity: cfg.charRarity,
      weaponRarity: cfg.weaponRarity,
      base: {
        attack: [atk1, atk100],
        defense: [def1, def100],
        hp: [hp1, hp100],
        healing: [heal1, heal100],
      },
      flat: {
        accuracy,
        evasion,
        critical_rate: crit_rate,
        critical_damage: crit_damage,
        stability,
        firing_range,
        cc_strength,
        cc_resistance,
        attack_speed,
        movement_speed,
        cost_recovery,
        ammo,
      },
      wep: {
        attack: [wepAtk1, wepAtk100],
        defense: [wepDef1, wepDef100],
        hp: [wepHp1, wepHp100],
        healing: [wepHeal1, wepHeal100],
      },
    })),
  };

  return statsOut;
}

/**
 * Parse characters list page
 */
export async function searchCharacters(query = {}) {
  const { status, html } = await fetchHtml(CHARACTERS_URL);
  if (status !== 200) {
    return [
      {
        creator: 'azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
        error: `ERROR ${status}: Failed to fetch characters list`,
      },
      { data: [] },
    ];
  }

  const $ = cheerio.load(html);
  const results = [];

  $('table.wikitable tbody tr').each((_, row) => {
    const $row = $(row);
    const cells = $row.find('td');
    if (cells.length < 8) return;

    let name = '';
    let href = '';
    $row.find('td a[href*="/wiki/"]').each((_, a) => {
      const t = $(a).text().trim();
      if (t && !name) {
        name = t;
        href = $(a).attr('href') || '';
      }
    });

    if (!name) {
      const imgAlt = $row.find('td img[alt]').first().attr('alt');
      if (imgAlt) {
        name = imgAlt.trim();
        href = $row.find('td a[href*="/wiki/"]').first().attr('href') || '';
      }
    }
    if (!name) return;

    const url = href.startsWith('http') ? href : `${BASE_URL}${href}`;
    const texts = cells.map((_, c) => $(c).text().trim()).get();

    const rarityCount = cells.eq(2).find('img').length;
    const rarity = rarityCount > 0 ? `${rarityCount}★` : texts[2] || '';
    const school = texts[3] || '';
    const role = texts[4] || '';
    const position = texts[5] || '';
    const attack_type = texts[6] || '';
    const armor_type = texts[7] || '';
    const combat_class = texts[8] || '';
    const weapon = texts[9] || '';
    const release_date = texts[texts.length - 1] || '';

    const img = $row.find('img').first();
    let image = img.attr('src') || img.attr('data-src') || '';
    if (image && image.startsWith('//')) image = 'https:' + image;
    if (image && image.startsWith('/')) image = BASE_URL + image;

    if (query.search && !matchFilter(name, query.search)) return;
    if (query.school && !matchFilter(school, query.school)) return;
    if (query.role && !matchFilter(role, query.role)) return;
    if (query.position && !matchFilter(position, query.position)) return;
    if (query.attacktype && !matchFilter(attack_type, query.attacktype)) return;
    if (query.armortype && !matchFilter(armor_type, query.armortype)) return;
    if (query.combatclass && !matchFilter(combat_class, query.combatclass)) return;
    if (query.weapontype && !matchFilter(weapon, query.weapontype)) return;
    if (query.rarity && !matchFilter(rarity, query.rarity)) return;

    results.push({
      name,
      url,
      rarity,
      school,
      role,
      position,
      attack_type,
      armor_type,
      combat_class,
      weapon,
      release_date,
      image,
    });
  });

  return [
    {
      creator: 'azén',
      status: 200,
      response: 'OK',
    },
    {
      data: results,
    },
  ];
}

/**
 * Parse full character info page
 */
export async function getCharacterInfo(name, modelsOpt = {}) {
  const pageName = name.replace(/ /g, '_');
  const url = `${BASE_URL}/wiki/${encodeURIComponent(pageName)}`;

  const { status, html } = await fetchHtml(url);
  if (status !== 200) {
    return [
      {
        creator: 'azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
        error: `ERROR ${status}: Character "${name}" not found`,
      },
      { data: [] },
    ];
  }

  const $ = cheerio.load(html);

  const getInfobox = (label) => {
    const row = $(`th:contains("${label}")`).parent();
    return row.find('td').text().trim() || null;
  };

  const fullNameRow = $('th:contains("Full Name")').parent().find('td');
  let full_name = null;
  let full_name_jp = null;
  if (fullNameRow.length) {
    const jpSpan = fullNameRow.find('[lang="ja"]').first();
    full_name_jp = jpSpan.text().trim() || null;
    const tdClone = fullNameRow.clone();
    tdClone.find('hr, span[lang="ja"]').remove();
    full_name = tdClone.text().trim() || fullNameRow.text().trim();
  }

  const age = getInfobox('Age');
  const birthday = getInfobox('Birthday');
  const height = getInfobox('Height');
  const hobbies = getInfobox('Hobbies');
  const designer = getInfobox('Designer');
  const illustrator = getInfobox('Illustrator');
  const voice = getInfobox('Voice');
  const release_date = getInfobox('Release Date JP') || getInfobox('Release Date');

  let school = null;
  let role = null;
  let position = null;
  let attack_type = null;
  let armor_type = null;
  let combat_class = null;
  let weapon = null;

  $('table').first().find('tr').each((_, tr) => {
    const text = $(tr).text();
    if (text.includes('School') && text.includes('Role')) {
      const tds = $(tr).next().find('td');
      school = tds.eq(0).text().trim() || null;
      const rolePos = tds.eq(1).text().trim();
      if (rolePos.includes('/')) {
        const parts = rolePos.split('/');
        role = parts[0].trim();
        position = parts[1].trim();
      } else {
        role = rolePos;
      }
    }
    if (text.includes('Damage Type')) {
      attack_type = $(tr).find('td').text().trim() || null;
    }
    if (text.includes('Armor Type')) {
      armor_type = $(tr).find('td').text().trim() || null;
    }
    if (text.includes('Combat Class')) {
      combat_class = $(tr).find('td').text().trim() || null;
    }
  });

  const weaponMatch = html.match(/\b(AR|SMG|HG|SG|SR|MG|GL|RL|RG)\b/);
  if (weaponMatch) weapon = weaponMatch[1];

  let background = '';
  const bgHeader = $('h2, h3').filter((_, el) => $(el).text().includes('Background'));
  if (bgHeader.length) {
    background = bgHeader.nextUntil('h2, h3').text().trim();
  }

  // Comprehensive stats matrix (all stars, lv 1 and lv 90, all equipment tiers)
  const stats = buildStatsMatrix($);

  // Skills
  const skills = {
    ex: null,
    normal: [],
    passive: [],
    sub: [],
  };

  $('table.ba-template-skilltable').each((_, tbl) => {
    const $tbl = $(tbl);
    const text = $tbl.text();
    let type = null;

    const firstHeader = $tbl.find('tr.summary td').first().text().trim();
    if (/EX Skill/i.test(firstHeader)) {
      type = 'ex';
    } else if (/Gear Normal Skill/i.test(text) || /Normal Skill/i.test(text)) {
      type = 'normal';
    } else if (/Weapon Passive Skill/i.test(text) || /Passive Skill/i.test(text)) {
      type = 'passive';
    } else if (/Sub Skill/i.test(text)) {
      type = 'sub';
    }
    if (!type) return;

    const costMatch = text.match(/Cost\s*(\d+)/i);
    const cost = costMatch ? costMatch[1] : null;

    const nameEl = $tbl.find('tr.summary td p b').first();
    const skillName =
      nameEl.text().replace(/\s+/g, ' ').trim() || $tbl.find('b, strong').first().text().trim();

    const levels = {};
    $tbl.find('tr').each((_, tr) => {
      const tds = $(tr).find('td');
      if (tds.length >= 2) {
        const lvText = tds.eq(0).text().trim();
        const desc = tds.eq(tds.length - 1).text().trim();
        if (/^\d+$/.test(lvText) && desc) {
          levels[`lv_${lvText}`] = desc;
        }
      }
    });

    const entry = {
      name: skillName,
      ...(cost ? { cost } : {}),
      levels,
    };

    if (type === 'ex') {
      skills.ex = entry;
    } else {
      skills[type].push(entry);
    }
  });

  // Images
  const image = {
    profile_image: null,
    artwork: null,
    chibi: null,
    portrait: null,
    weapon: null,
    memorial_lobby: null,
    sprites: [],
  };

  const toAbsUrl = (src) => {
    if (!src) return null;
    if (src.startsWith('//')) return 'https:' + src;
    if (src.startsWith('/')) return BASE_URL + src;
    return src;
  };

  // Extract from tabber header & panels
  $('.character-images .tabber__tab').each((_, tab) => {
    const label = $(tab).text().trim().toLowerCase();
    const id = $(tab).attr('aria-controls');
    const panel = id ? $(`#${id}`) : null;
    if (!panel || !panel.length) return;

    const img = panel.find('img').first();
    const imgSrc = toAbsUrl(img.attr('src') || img.attr('data-src'));
    const videoSrc = toAbsUrl(panel.find('.video').attr('data-videosrc') || panel.find('video source').attr('src'));

    if (label.includes('profile')) {
      image.profile_image = imgSrc;
    } else if (label.includes('artwork')) {
      image.artwork = imgSrc;
    } else if (label.includes('chibi')) {
      image.chibi = videoSrc || imgSrc;
    } else if (label.includes('portrait')) {
      image.portrait = imgSrc;
    } else if (label.includes('memorial') || label.includes('lobby')) {
      image.memorial_lobby = imgSrc;
    }
  });

  const mainImg = $('table.infobox img, .mw-parser-output img').first();
  if (mainImg.length && !image.profile_image) {
    const src = toAbsUrl(mainImg.attr('src') || mainImg.attr('data-src'));
    image.profile_image = src;
    if (!image.portrait) image.portrait = src;
  }

  // Weapon image from weapontable if available
  const wepImg = $('table.ba-template-uniqueweapon img').first();
  if (wepImg.length) {
    image.weapon = toAbsUrl(wepImg.attr('src') || wepImg.attr('data-src'));
  }

  try {
    const galleryUrl = `${url}/gallery`;
    const { status: gStatus, html: gHtml } = await fetchHtml(galleryUrl);
    if (gStatus === 200) {
      const $g = cheerio.load(gHtml);
      $g('img').each((_, img) => {
        let src = toAbsUrl($g(img).attr('src') || $g(img).attr('data-src'));
        if (!src) return;
        if (src.includes(pageName.split('_')[0]) && !src.includes('100px-Portrait')) {
          image.sprites.push(src);
        }
      });
      image.sprites = [...new Set(image.sprites)];
    }
  } catch (_) {}

  // Unique weapon
  let unique_weapon = null;
  const wepTable = $('table.ba-template-uniqueweapon');
  if (wepTable.length) {
    const mainName = wepTable.find('.weapon-name-main').text().trim();
    const subName = wepTable.find('.weapon-name-sub').text().trim();
    const wepName =
      [mainName, subName].filter(Boolean).join(' • ') ||
      wepTable.find('big, b, th, td').first().text().trim();
    const desc =
      wepTable.find('.tabber__panel').first().text().trim() ||
      wepTable.find('tr').first().find('p').next().text().trim();
    const wepImg = wepTable.find('img').first();
    const wepImage = wepImg.length ? toAbsUrl(wepImg.attr('src') || wepImg.attr('data-src')) : null;

    unique_weapon = {
      name: wepName,
      image: wepImage,
      description: desc,
    };
  }

  // Unique gear info if present
  let unique_gear = null;
  const gearTbl = $('table.ba-template-uniquegear');
  if (gearTbl.length) {
    const mainGName = gearTbl.find('.gear-name-main').text().trim();
    const subGName = gearTbl.find('.gear-name-sub').text().trim();
    const gName = [mainGName, subGName].filter(Boolean).join(' • ') || 'Unique Gear';
    const gDesc =
      gearTbl.find('.gear-description').text().trim() ||
      gearTbl.find('.tabber__panel').first().text().trim() ||
      gearTbl.find('td').last().text().trim();
    const gImg = gearTbl.find('img').first();
    const gImage = gImg.length ? toAbsUrl(gImg.attr('src') || gImg.attr('data-src')) : null;

    unique_gear = {
      name: gName,
      image: gImage,
      description: gDesc,
    };
  }

  // Affection ranks & bonuses — AGREGASI SEMUA tabel affection (semua versi karakter),
  // supaya sama persis dengan affectionBonus yang dipakai computeValues (stats matrix).
  let affection_rank = null;
  const affTables = $('.character-affectiontable');
  if (affTables.length) {
    const byLevel = new Map(); // level -> { statLower: val } (jumlahan semua tabel)

    affTables.each((_, tbl) => {
      $(tbl).find('.affection-data div').each((_, el) => {
        const lv = parseInt($(el).attr('data-level'), 10);
        if (!lv) return;
        const statsAttr = $(el).attr('data-stats') || '';
        if (!byLevel.has(lv)) byLevel.set(lv, {});
        const bonus = byLevel.get(lv);
        statsAttr.split(' ').forEach((part) => {
          const [stat, valStr] = part.split('+');
          if (stat && valStr) {
            const val = parseInt(valStr, 10) || 0;
            const sLower = stat.toLowerCase();
            bonus[sLower] = (bonus[sLower] || 0) + val;
          }
        });
      });
    });

    const tracked = ['attack', 'defense', 'hp', 'healing'];
    const ranks = [];
    const cum = { attack: 0, defense: 0, hp: 0, healing: 0 };

    for (const lv of [...byLevel.keys()].sort((a, b) => a - b)) {
      const bonus = byLevel.get(lv);
      for (const k of tracked) if (bonus[k]) cum[k] += bonus[k];
      ranks.push({
        level: lv,
        bonus,
        total: Object.fromEntries(tracked.filter(k => cum[k] > 0).map(k => [k, cum[k]])),
      });
    }

    affection_rank = {
      max_level: ranks.length ? ranks[ranks.length - 1].level : 50,
      total_bonus: Object.fromEntries(tracked.filter(k => cum[k] > 0).map(k => [k, cum[k]])),
      ranks,
    };
  }

  // 3D Models (Always enabled by default)
  const threed = await get3DModels(modelsOpt?.name || name.split(' ')[0], modelsOpt || {});

  const result = {
    name,
    full_name,
    full_name_jp,
    rarity: null,
    school,
    role,
    position,
    attack_type,
    armor_type,
    combat_class,
    weapon,
    age,
    birthday,
    height,
    hobbies,
    designer,
    illustrator,
    voice,
    release_date,
    background,
    image,
    stats,
    skills,
    unique_weapon,
    unique_gear,
    affection_rank,
    '3dmodels': threed,
  };

  return [
    {
      creator: 'azén',
      status: 200,
      response: 'OK',
    },
    {
      data: [result],
    },
  ];
}

const RAW_MODEL_BASE = 'https://raw.githubusercontent.com/lihaohong6/BlueArchiveModels/main/';
const MODEL_DATA_URL = `${BASE_URL}/wiki/Module:ModelViewer/data.json?action=raw`;

let cachedModelData = null;

async function fetchModelData() {
  if (cachedModelData) return cachedModelData;
  try {
    const { status, html } = await fetchHtml(MODEL_DATA_URL);
    if (status === 200) {
      cachedModelData = JSON.parse(html);
      return cachedModelData;
    }
  } catch (_) {}
  return null;
}

/**
 * Get 3D model info with real animations from GLB metadata
 */
export async function get3DModels(charName, opt = {}) {
  try {
    const baseName = charName.replace(/ \(.*\)/, '').trim();
    const dataJson = await fetchModelData();

    let models = [];
    if (dataJson && Array.isArray(dataJson.characters)) {
      const charEntry = dataJson.characters.find(
        (c) => normalize(c.name) === normalize(baseName)
      );
      if (charEntry && Array.isArray(charEntry.models)) {
        models = charEntry.models.map((m) => {
          const fileName = m.file || `${encodeURIComponent(m.id)}.glb`;
          return {
            id: m.id,
            label: m.label || m.id,
            skin: m.skin || '',
            file: `${RAW_MODEL_BASE}${fileName}`,
            cdn_jsdelivr: `${MODEL_CDN}${fileName}`,
          };
        });
      }
    }

    if (!models.length) {
      const variants = ['', ' (Swimsuit)', ' (Racing)', ' (Dress)', ' (New Year)', ' (Pajama)', ' (Band)'];
      for (const v of variants) {
        const id = `${baseName}${v}`.trim();
        const file = encodeURIComponent(`${id}.glb`);
        models.push({
          id,
          label: id,
          skin: v ? v.replace(/[ ()]/g, '') : '',
          file: `${RAW_MODEL_BASE}${file}`,
          cdn_jsdelivr: `${MODEL_CDN}${file}`,
        });
      }
    }

    // Extract exact animation list from the base GLB model metadata
    let animations = [];
    try {
      const rawUrl = `${RAW_MODEL_BASE}${encodeURIComponent(baseName)}.glb`;
      const headBuf = execFileSync('curl', ['-ksS', '-m', '10', '-r', '0-50000', '-A', UA, rawUrl]);
      if (headBuf.length >= 20 && headBuf.subarray(0, 4).toString('ascii') === 'glTF') {
        const chunkLen = headBuf.readUInt32LE(12);
        const jsonBuf = execFileSync('curl', [
          '-ksS',
          '-m',
          '15',
          '-r',
          `20-${19 + chunkLen}`,
          '-A',
          UA,
          rawUrl,
        ]);
        const gltf = JSON.parse(jsonBuf.toString('utf8'));
        if (Array.isArray(gltf.animations)) {
          animations = gltf.animations.map((a) => a.name).filter(Boolean);
        }
      }
    } catch (_) {}

    if (!animations.length) {
      animations = [
        'Cafe_Reaction',
        'Cafe_Idle',
        'Cafe_Walk',
        'Formation_Idle',
        'Formation_Pickup',
        'Exs_Cutin',
        'Exs',
        'Victory_Start',
        'Victory_End',
        'Normal_Idle',
        'Normal_Attack_Start',
        'Normal_Attack_Ing',
        'Normal_Attack_End',
        'Normal_Reload',
        'TSS_Interaction01',
      ];
    }

    const filteredModels =
      opt.models === 'request'
        ? models
        : models.filter((m) => normalize(m.id).includes(normalize(opt.models || baseName)));

    const result = {
      cdn_base: RAW_MODEL_BASE,
      models: filteredModels,
      animations,
      download: filteredModels[0]?.file || models[0]?.file || null,
    };

    return result;
  } catch (err) {
    return {
      cdn_base: RAW_MODEL_BASE,
      models: [],
      animations: [],
      download: null,
      error: err.message,
    };
  }
}

/**
 * Main export
 * @param {object} opts
 * @param {object} [opts.query] - search filters
 * @param {object|string} [opts.info] - character name or { name, 3dmodels }
 */
export async function bachar(opts = {}) {
  try {
    if (opts.info) {
      const info = typeof opts.info === 'string' ? { name: opts.info } : opts.info;
      if (!info.name) {
        return [
          {
            creator: 'azén',
            status: 400,
            response: 'Bad Request',
            error: 'ERROR 400: info.name is required',
          },
          { data: [] },
        ];
      }
      return await getCharacterInfo(info.name, info['3dmodels'] || {});
    }

    const query = opts.query || opts;
    return await searchCharacters(query);
  } catch (err) {
    return [
      {
        creator: 'azén',
        status: 500,
        response: 'Internal Server Error',
        error: `ERROR 500: ${err?.message || 'Unexpected error'}`,
      },
      { data: [] },
    ];
  }
}

export default bachar;
