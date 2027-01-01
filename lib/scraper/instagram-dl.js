/**
 * Name: instagram-downloader
 * Creator: Azén
 * Description: Download Instagram post/reel media (video, photo, carousel) with caption & author info
 * Date: 2026-10-16
 * Tools/Library: Nodejs/axios
 **/

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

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

const HEADERS_MEDIA = {
  'User-Agent': UA,
  Accept: '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Content-Type': 'application/x-www-form-urlencoded',
  Origin: 'https://downloadgram.org',
  Referer: 'https://downloadgram.org/',
};

// Full browser headers so Instagram serves the server-rendered embed page
const HEADERS_EMBED = {
  'User-Agent': UA,
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randDelay = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

function isValidInstagramUrl(url) {
  return /^https?:\/\/(www\.)?instagram\.com\/(p|reel|reels|tv)\/[A-Za-z0-9_-]+\/?(?:[?#].*)?$/i.test(
    url
  );
}

// The API answers with a JS snippet where whitespace/quotes are \xNN escaped
function unescapeFragment(raw) {
  return String(raw).replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );
}

// Decode the JWT attached to every CDN link (holds original URL + expiry)
function decodeCdnToken(link) {
  try {
    const token = link.split('token=')[1];
    if (!token) return { original: null, expires: null };
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8')
    );
    return {
      original: payload.url || null,
      expires: typeof payload.exp === 'number' ? payload.exp : null,
    };
  } catch {
    return { original: null, expires: null };
  }
}

// Captions arrive as a JS-escaped string, unescape in layers until clean
function decodeEscapedText(value) {
  let cur = value;
  for (let i = 0; i < 4 && cur.includes('\\'); i++) {
    try {
      cur = JSON.parse('"' + cur + '"');
    } catch {
      break;
    }
  }
  return cur
    .replace(/\\u([0-9a-fA-F]{4})\\u([0-9a-fA-F]{4})/g, (_, hi, lo) =>
      String.fromCharCode(parseInt(hi, 16), parseInt(lo, 16))
    )
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .trim();
}

function parseMedia(raw) {
  const html = unescapeFragment(raw);

  if (!html.includes('token=')) {
    return { error: 'Media not found' };
  }

  const media = [];
  let work = html;

  // Video items: <video poster="thumb"><source src="mp4"></video>
  const videoRe =
    /<video[^>]*poster\s*=\s*"([^"]+)"[^>]*>[\s\S]*?<source[^>]*src\s*=\s*"([^"]+)"/gi;
  let m;
  while ((m = videoRe.exec(html)) !== null) {
    media.push({
      type: 'video',
      download: m[2],
      thumbnail: m[1],
    });
    work = work.replace(m[0], '');
  }

  // Image items: <img src="thumb"> ... <a href="same">DOWNLOAD</a>
  const imageRe = /<img[^>]*src\s*=\s*"([^"]+)"[\s\S]{0,400}?<a[^>]*href\s*=\s*"([^"]+)"/gi;
  while ((m = imageRe.exec(work)) !== null) {
    media.push({
      type: 'image',
      download: m[2],
      thumbnail: m[1],
    });
  }

  if (!media.length) {
    return { error: 'Media not found' };
  }

  for (const item of media) {
    const { original, expires } = decodeCdnToken(item.download);
    item.original = original;
    item.expires = expires;
  }

  return { media };
}

async function fetchMedia(url) {
  let lastStatus = 500;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await axios.post(
      'https://api.downloadgram.org/media',
      new URLSearchParams({ url, v: '3', lang: 'en' }).toString(),
      {
        httpsAgent: AGENT,
        timeout: 20000,
        headers: HEADERS_MEDIA,
        validateStatus: () => true,
      }
    );

    if (res.status === 429) {
      lastStatus = 429;
      if (attempt === 0) {
        await sleep(randDelay(12000, 18000));
        continue;
      }
      break;
    }

    if (res.status !== 200) {
      throw { status: res.status };
    }

    const parsed = parseMedia(res.data);
    if (parsed.error) {
      throw { status: 404, message: parsed.error };
    }
    return parsed.media;
  }

  throw { status: lastStatus };
}

// Caption/author/likes from Instagram's public embed page (soft-fail)
async function fetchMeta(url) {
  try {
    const res = await axios.get(url.replace(/\/+$/, '') + '/embed/captioned/', {
      httpsAgent: AGENT,
      timeout: 20000,
      headers: HEADERS_EMBED,
      validateStatus: () => true,
    });
    if (res.status !== 200) return null;

    const html = String(res.data);
    const pick = (re) => {
      const m = html.match(re);
      return m ? m[1] : null;
    };

    const typename = pick(/\\"__typename\\":\\"(\w+)\\"/) || pick(/"__typename":"(\w+)"/);
    const username =
      pick(/\\"owner\\":\{\\"id\\":\d+,\\"username\\":\\"([A-Za-z0-9._]+)\\"/) ||
      pick(/\\"username\\":\\"([A-Za-z0-9._]+)\\"/) ||
      pick(/"username":"([A-Za-z0-9._]+)"/);
    const verified = pick(/\\"is_verified\\":(true|false)/) === 'true';
    const likesRaw =
      pick(/\\"edge_media_preview_like\\":\{\\"count\\":(\d+)/) ||
      pick(/"edge_media_preview_like":\{"count":(\d+)/) ||
      pick(/([\d,]+)\s+likes/);
    const captionRaw = pick(
      /\\"edge_media_to_caption\\":\{\\"edges\\":\[\{\\"node\\":\{\\"text\\":\\"((?:[^"\\]|\\.)*)\\"/
    );

    return {
      typename: typename || null,
      username: username || null,
      verified: username ? verified : null,
      likes: likesRaw ? parseInt(likesRaw.replace(/,/g, ''), 10) : null,
      caption: captionRaw ? decodeEscapedText(captionRaw) : null,
    };
  } catch {
    return null;
  }
}

function resolveType(meta, media) {
  if (meta?.typename === 'GraphVideo') return 'video';
  if (meta?.typename === 'GraphImage') return 'image';
  if (meta?.typename === 'GraphSidecar') return 'carousel';
  if (media.length > 1) return 'carousel';
  return media[0]?.type || 'image';
}

export async function downloader(url) {
  try {
    if (!url || typeof url !== 'string' || !isValidInstagramUrl(url.trim())) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request' },
        { data: null },
      ];
    }

    const postUrl = url.trim();

    // Step 1: media links via downloadgram API
    const media = await fetchMedia(postUrl);

    // Random delay before the second request (rate-limit friendly)
    await sleep(randDelay(4000, 6500));

    // Step 2: caption/author/likes via Instagram embed page (optional)
    const meta = await fetchMeta(postUrl);

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          postUrl,
          type: resolveType(meta, media),
          caption: meta?.caption ?? null,
          author: {
            username: meta?.username ?? null,
            verified: meta?.verified ?? null,
          },
          likes: meta?.likes ?? null,
          count: media.length,
          media,
        },
      },
    ];
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : err.response?.status ?? 500;
    return [
      {
        creator: 'Azén',
        status,
        response: err?.message || HTTP_STATUS[status] || 'Unknown',
      },
      { data: null },
    ];
  }
}
