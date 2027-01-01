/**
 * Name: otakudesu-stream
 * Creator: azén
 * Description: Ambil playlist HLS satu episode Otakudesu (embed putarin.xyz, AES-256-GCM)
 * Date: 02-11-2026
 * Library: cheerio, node:fetch, node:crypto
 * Node: v22.23.3
 **/

import * as cheerio from 'cheerio';
import { createDecipheriv } from 'node:crypto';

const BASE_URL = 'https://ww2.otakudesu.biz';
const PLAYER_HOST = 'https://putarin.xyz';

const HTTP_STATUS = {
  200: 'OK',
  301: 'Moved Permanently',
  302: 'Found',
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const decode = (value) =>
  String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCodePoint(Number(n));
      } catch {
        return '';
      }
    })
    .replace(/\s+/g, ' ')
    .trim();

const fail = (status, message) => [
  {
    creator: 'azén',
    status,
    response: HTTP_STATUS[status] ?? 'Unknown',
    error: `ERROR ${status} ${HTTP_STATUS[status] ?? 'Unknown'}: ${message}`,
  },
  {
    data: [],
  },
];

const httpsUrl = (value, base) => {
  if (!value) return '';
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('http')) return value;
  return new URL(value, base).href;
};

/**
 * Config player: window.__PX = { n, d }.
 * d = base64( 12 byte IV + ciphertext + 16 byte tag ), kunci hex dari /api/pk?n=
 * @param {string} packed
 * @param {string} keyHex
 */
const decryptPlayer = (packed, keyHex) => {
  const raw = Buffer.from(packed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  const plain = Buffer.concat([
    decipher.update(raw.subarray(12, raw.length - 16)),
    decipher.final(),
  ]);
  return JSON.parse(plain.toString('utf8'));
};

/**
 * @param {string} episodeUrl URL penuh https://ww2.otakudesu.biz/nonton/<slug>/
 */
export async function stream(episodeUrl) {
  try {
    if (typeof episodeUrl !== 'string' || !episodeUrl.includes('/nonton/')) {
      return fail(400, 'URL episode tidak valid');
    }

    await delay(Math.floor(Math.random() * 400) + 200);

    const page = await fetch(episodeUrl, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
        Referer: `${BASE_URL}/`,
      },
    });
    if (page.status !== 200) return fail(page.status, 'halaman episode gagal');

    const html = await page.text();
    const $ = cheerio.load(html);
    const title = decode($('h1.ot-h1').first().text())
      .replace(/^tonton\s+/i, '')
      .replace(/\s+sub indo$/i, '');
    const embed = $('div.ot-player iframe').attr('src') || '';
    const poster = $('div.ot-det-po img').attr('src') || '';
    if (!embed) return fail(404, 'player tidak ketemu');

    const embedRes = await fetch(embed, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html',
        Referer: episodeUrl,
      },
    });
    if (embedRes.status !== 200) return fail(embedRes.status, 'embed player gagal');
    const embedHtml = await embedRes.text();
    const packed = embedHtml.match(/window\.__PX\s*=\s*(\{.*?\});/);
    if (!packed) return fail(502, 'config player tidak ketemu');
    const config = JSON.parse(packed[1]);

    const keyRes = await fetch(`${PLAYER_HOST}/api/pk?n=${encodeURIComponent(config.n)}`, {
      headers: {
        'User-Agent': UA,
        Referer: embed,
      },
    });
    const keyHex = (await keyRes.text()).trim();
    if (keyRes.status !== 200 || keyHex.length < 64) return fail(502, 'kunci stream gagal diambil');

    let player;
    try {
      player = decryptPlayer(config.d, keyHex);
    } catch (err) {
      return fail(502, `dekripsi stream gagal: ${err.message}`);
    }

    const playlist = httpsUrl(player.file || '', `${PLAYER_HOST}/`);
    if (!playlist) return fail(502, 'playlist kosong');

    const listRes = await fetch(playlist, {
      headers: {
        'User-Agent': UA,
        Accept: '*/*',
        Referer: embed,
      },
    });
    if (listRes.status !== 200) return fail(listRes.status, 'playlist gagal diambil');
    const body = await listRes.text();
    if (!body.includes('#EXTM3U')) return fail(502, 'playlist bukan m3u8');

    const segments = [];
    let pending = null;
    let duration = 0;
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith('#EXTINF:')) {
        pending = Number.parseFloat(line.slice(8)) || 0;
        continue;
      }
      if (!line || line.startsWith('#')) continue;
      const seconds = pending ?? 0;
      duration += seconds;
      segments.push({
        url: httpsUrl(line, playlist),
        duration: seconds,
      });
      pending = null;
    }

    const episode = Number((title.match(/episode\s+(\d+)/i) || [])[1]) || null;

    return [
      {
        creator: 'azén',
        status: 200,
        response: HTTP_STATUS[200],
      },
      {
        data: [
          {
            title,
            episode,
            url: episodeUrl,
            embed,
            poster: player.image || poster,
            type: player.type || 'hls',
            playlist,
            duration: Math.round(duration),
            segments,
          },
        ],
      },
    ];
  } catch (err) {
    const status = err?.status ?? 500;
    return fail(status, err?.message ?? 'An unexpected error occurred');
  }
}
