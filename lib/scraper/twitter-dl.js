/**
 * Name: twitter-dl
 * Creator: Azén
 * Description: Download video/gambar dari tweet X (Twitter) — tanpa API key,
 *              tanpa browser, tanpa login
 * Date: 2026-10-23
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Jalur utama: API publik FxTwitter (pembaca tweet pihak ketiga yang populer):
 *     GET https://api.fxtwitter.com/i/status/<id_tweet>
 *   Balasannya JSON langsung (bukan HTML), TANPA auth. Bentuk penting:
 *     { code, message, tweet: { id, url, text, author{name,screen_name},
 *       replies/retweets/likes/views/bookmarks/quotes, created_at,
 *       media: { all: [ ... ] } } }
 *   Item media:
 *     - foto : { type:"photo", url, width, height, altText }
 *     - video: { type:"video", url(mp4 terbaik), thumbnail_url, duration,
 *                width, height, formats:[{url,bitrate,container,codec}] }
 *     - gif  : type:"gif" (struktur sama seperti video)
 *   formats berisi varian mp4 (320x400/480x600/720x900/1080x1350 dst) DAN m3u8
 *   (HLS) — m3u8 DIBUANG karena bukan file mp4 utuh.
 * - id tweet diambil dari URL apa pun (x.com/twitter.com, /status/<id>, tambahan
 *   /photo/1, /video/1, query ?s=20 dsb). Username di URL tidak dipakai → pakai
 *   endpoint /i/status/<id> supaya username salah/berubah tidak bikin 404.
 * - Host alternatif: api.vxtwitter.com KENA Cloudflare (403 "Just a moment") dan
 *   api.fixupx.com DNS mati → FxTwitter satu-satunya yang jalan (2026-10-23).
 * - Video lama/quote media: `tweet.quote` bisa punya media sendiri — kalau tweet
 *   utama kosong, media quote dipakai sebagai cadangan.
 * - Link video.twimg.com/pbs.twimg.com bersifat sementara (token tag) → pakai
 *   langsung, jangan disimpan lama.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const API_BASE = 'https://api.fxtwitter.com';
const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

const mapTransport = (err) => {
  if (err?.code === 'TIMEOUT') return { status: 504, response: HTTP_STATUS[504] };
  const code = err?.code || '';
  if (['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED'].includes(code)) return { status: 504, response: HTTP_STATUS[504] };
  if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(code)) return { status: 502, response: HTTP_STATUS[502] };
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { status: 503, response: HTTP_STATUS[503] };
  const st = Number(err?.response?.status);
  if (st) return { status: st, response: HTTP_STATUS[st] || `HTTP ${st}` };
  return { status: 502, response: String(err?.message || HTTP_STATUS[502]).slice(0, 220) };
};

/** ambil id tweet + username (opsional) dari berbagai bentuk URL */
function parseTweetUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|mobile|m)\./, '');
  if (!['x.com', 'twitter.com', 'fxtwitter.com', 'vxtwitter.com'].includes(host)) return null;
  const m = /\/status(?:es)?\/(\d{15,25})/.exec(u.pathname);
  if (!m) return null;
  const user = /^\/([A-Za-z0-9_]{1,30})\//.exec(u.pathname)?.[1] || null;
  return { id: m[1], username: user };
}

/** ubah satu item media FxTwitter → entri media siap unduh */
function mapMedia(item) {
  if (!item || typeof item !== 'object') return [];
  const type = String(item.type || '').toLowerCase();
  if (type === 'photo') {
    if (!item.url) return [];
    return [
      {
        type: 'photo',
        quality: 'orig',
        url: item.url,
        width: item.width ?? null,
        height: item.height ?? null,
        duration: null,
        thumbnail: null,
        alt: item.altText || null,
        variants: [],
      },
    ];
  }
  if (type !== 'video' && type !== 'gif') return [];

  const variants = [];
  for (const f of Array.isArray(item.formats) ? item.formats : []) {
    if (!f?.url || String(f.container || '').toLowerCase() !== 'mp4') continue; // m3u8 dibuang
    const dim = /(?:^|\/)(\d{2,4})x(\d{2,4})\//.exec(f.url) || [];
    const width = dim[1] ? Number(dim[1]) : null;
    const height = dim[2] ? Number(dim[2]) : null;
    variants.push({
      brand: /[?&]tag=/.test(f.url) ? 'twitter' : 'twitter',
      url: f.url,
      width,
      height,
      quality: height ? `${height}p` : 'mp4',
      bitrate: Number.isFinite(f.bitrate) ? f.bitrate : null,
      container: 'mp4',
      codec: f.codec || null,
    });
  }
  variants.sort((a, b) => (b.bitrate ?? b.height ?? 0) - (a.bitrate ?? a.height ?? 0));

  const best = variants[0] || null;
  const url = best?.url || item.url || null;
  if (!url) return [];
  return [
    {
      type: type === 'gif' ? 'gif' : 'video',
      quality: 'hd',
      url,
      width: best?.width ?? item.width ?? null,
      height: best?.height ?? item.height ?? null,
      duration: Number.isFinite(item.duration) ? item.duration : null,
      thumbnail: item.thumbnail_url || null,
      alt: null,
      variants,
    },
  ];
}

/** ambil media dari tweet utama; kalau kosong pakai media quote tweet */
function collectMedia(tweet) {
  const own = (tweet?.media?.all || []).flatMap(mapMedia);
  if (own.length) return { media: own, source: 'tweet' };
  const quoted = (tweet?.quote?.media?.all || []).flatMap(mapMedia);
  if (quoted.length) return { media: quoted, source: 'quote' };
  return { media: [], source: null };
}

async function fetchTweet(id) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await axios.get(`${API_BASE}/i/status/${id}`, {
        httpsAgent: AGENT,
        timeout: 30000,
        maxRedirects: 3,
        maxContentLength: 4 * 1024 * 1024,
        validateStatus: () => true,
        headers: { Accept: 'application/json', 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      });
      return { status: res.status, json: res.data || {} };
    } catch (err) {
      lastErr = err;
      if (attempt < 2) await sleep(rand(800, 1600));
    }
  }
  throw lastErr;
}

/**
 * @param {string} url  link tweet (x.com/twitter.com/…/status/<id> apa pun)
 * @param {object} [opts]
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function dl(url, opts = {}) {
  try {
    if (typeof url !== 'string' || !url.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'URL kosong' }, { data: null }];
    }
    const parsed = parseTweetUrl(url);
    if (!parsed) {
      return [{ creator: 'Azén', status: 400, response: 'URL tweet X/Twitter tidak valid' }, { data: null }];
    }

    await sleep(rand(300, 900)); // jeda acak biar sopan

    const { status, json } = await fetchTweet(parsed.id);
    if (status === 404 || Number(json?.code) === 404) {
      return [{ creator: 'Azén', status: 404, response: 'Tweet tidak ditemukan (dihapus/privat/id salah)' }, { data: null }];
    }
    if (status === 429) {
      return [{ creator: 'Azén', status: 429, response: HTTP_STATUS[429] }, { data: null }];
    }
    if (status !== 200 || Number(json?.code) !== 200 || !json?.tweet) {
      return [
        { creator: 'Azén', status: status === 200 ? 502 : status, response: String(json?.message || HTTP_STATUS[status] || 'Unknown') },
        { data: null },
      ];
    }

    const tweet = json.tweet;
    const { media, source } = collectMedia(tweet);
    if (!media.length) {
      return [{ creator: 'Azén', status: 404, response: 'Tweet tidak punya media (video/gambar)' }, { data: null }];
    }

    const video = media.find((m) => m.type === 'video' || m.type === 'gif') || null;
    const authorName = tweet.author?.name || tweet.author?.screen_name || null;
    const username = tweet.author?.screen_name ? `@${tweet.author.screen_name}` : null;
    const text = String(tweet.text || '').trim();

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          url: tweet.url || `https://x.com/i/status/${parsed.id}`,
          id: String(tweet.id || parsed.id),
          type: media.length === 1 ? media[0].type : 'mixed',
          title: text ? text.slice(0, 200) : null,
          text,
          author: authorName,
          username,
          thumbnail: (video && video.thumbnail) || (media.find((m) => m.type === 'photo')?.url ?? null),
          duration: video?.duration ?? null,
          created_at: tweet.created_at || null,
          stats: {
            likes: tweet.likes ?? null,
            retweets: tweet.retweets ?? null,
            replies: tweet.replies ?? null,
            views: tweet.views ?? null,
            bookmarks: tweet.bookmarks ?? null,
            quotes: tweet.quotes ?? null,
          },
          possibly_sensitive: !!tweet.possibly_sensitive,
          media_source: source,
          media: media.map(({ alt, variants, ...rest }) => ({
            ...rest,
            alt: alt || null,
            variants: opts.variants === false ? [] : variants,
          })),
        },
      },
    ];
  } catch (err) {
    const mapped = mapTransport(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: null }];
  }
}
