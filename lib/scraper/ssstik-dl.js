/**
 * Name: ssstik-downloader
 * Creator: Azén
 * Description: Download TikTok video without watermark via ssstik.io
 * Date: 2026-10-15
 * Tools/Library: Nodejs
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

const HEADERS = {
  'User-Agent': UA,
  Accept: '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Content-Type': 'application/x-www-form-urlencoded',
  Origin: 'https://ssstik.io',
  Referer: 'https://ssstik.io/',
};

function extractToken(html) {
  const tt = html.match(/s_tt\s*=\s*["']([^"']+)["']/);
  return tt?.[1] || '';
}

function isValidTikTokUrl(url) {
  return /^https?:\/\/([\w-]+\.)*(tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com|m\.tiktok\.com)\//i.test(url);
}

function parseResult(html) {
  // Remove script/style
  let text = html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');

  // Error detection
  const errorMatch = text.match(/<div[^>]*class="panel[^"]*notification[^"]*"[\s\S]*?<b>([^<]+)<\/b>[\s\S]*?<p>([^<]+)<\/p>/);
  if (errorMatch) {
    return { error: errorMatch[1].trim() + ': ' + errorMatch[2].trim() };
  }
  if (text.includes('This video is currently unavailable') || text.includes('Error code')) {
    const code = text.match(/Error code:\s*<\/b>\s*(\d+)/)?.[1] || '';
    return { error: `Video unavailable (error ${code})`.trim() };
  }

  // Title / author
  const h2 = text.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
  const title = h2 ? h2[1].replace(/<[^>]+>/g, '').trim() : '';

  // Caption / description (first paragraph in result)
  const descMatch = text.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
  const caption = descMatch ? descMatch[1].replace(/<[^>]+>/g, '').trim() : '';

  // Cover image
  const coverMatch = html.match(/background-image:\s*url\(([^)]+)\)/);
  const cover = coverMatch ? coverMatch[1].trim().replace(/^["']|["']$/g, '') : null;

  // Download links
  const links = [];
  const linkRegex = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRegex.exec(text)) !== null) {
    const href = m[1];
    const label = m[2].replace(/<[^>]+>/g, '').trim();
    if (href.startsWith('http') && label && !label.toLowerCase().includes('app')) {
      let type = 'unknown';
      const lower = label.toLowerCase();
      if (lower.includes('without watermark') || lower.includes('hd')) type = 'video_nowm';
      else if (lower.includes('mp3') || lower.includes('audio')) type = 'audio';
      else if (lower.includes('with watermark')) type = 'video_wm';
      links.push({ type, label, url: href });
    }
  }

  // Stats
  const stats = [];
  const statRegex = /<div[^>]*class="t_main"[^>]*>([\s\S]*?)<\/div>/gi;
  while ((m = statRegex.exec(text)) !== null) {
    stats.push(m[1].replace(/<[^>]+>/g, '').trim());
  }

  return {
    title,
    caption,
    cover,
    stats,
    links,
  };
}

export async function downloader(url) {
  try {
    if (!url || !isValidTikTokUrl(url)) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request' },
        { data: null },
      ];
    }

    // Step 1: fetch homepage to get session + token
    const homeRes = await axios.get('https://ssstik.io', {
      httpsAgent: AGENT,
      timeout: 15000,
      headers: { 'User-Agent': UA, Accept: 'text/html' },
      maxRedirects: 5,
    });

    const setCookies = homeRes.headers['set-cookie'] || [];
    const cookieStr = setCookies.map((c) => c.split(';')[0]).join('; ');
    const token = extractToken(homeRes.data);

    if (!token) {
      return [
        { creator: 'Azén', status: 503, response: 'Service Unavailable' },
        { data: null },
      ];
    }

    // Step 2: submit download
    const body = `id=${encodeURIComponent(url)}&locale=en&tt=${encodeURIComponent(token)}`;
    const res = await axios.post('https://ssstik.io/abc?url=dl', body, {
      httpsAgent: AGENT,
      timeout: 20000,
      headers: {
        ...HEADERS,
        Cookie: cookieStr,
      },
      validateStatus: () => true,
    });

    if (res.status !== 200) {
      return [
        {
          creator: 'Azén',
          status: res.status,
          response: HTTP_STATUS[res.status] ?? 'Unknown',
        },
        { data: null },
      ];
    }

    const parsed = parseResult(res.data);
    if (parsed.error) {
      return [
        { creator: 'Azén', status: 400, response: parsed.error },
        { data: null },
      ];
    }

    const videoNowm = parsed.links.find((l) => l.type === 'video_nowm')?.url || null;
    const audio = parsed.links.find((l) => l.type === 'audio')?.url || null;

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          title: parsed.title,
          caption: parsed.caption,
          cover: parsed.cover,
          stats: parsed.stats,
          video_nowm: videoNowm,
          audio: audio,
        },
      },
    ];
  } catch (err) {
    const status = err.response?.status ?? 500;
    return [
      {
        creator: 'Azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
      },
      { data: null },
    ];
  }
}
