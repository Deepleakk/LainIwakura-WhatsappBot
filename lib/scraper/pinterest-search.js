/**
 * Name: pinterest-search
 * Creator: Azén
 * Description: Search pins on Pinterest by keyword using BaseSearchResource API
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
  Accept: 'application/json, text/javascript, */*, q=0.01',
  'Accept-Language': 'en-US,en;q=0.9',
  'x-requested-with': 'XMLHttpRequest',
  'x-pinterest-appstate': 'active',
  'x-pinterest-pws-handler': 'www/search/[scope].js',
  'x-app-version': 'a406a26',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getCookies(query) {
  const sourceUrl = `/search/pins/?q=${encodeURIComponent(query)}`;
  const res = await axios.get(`https://www.pinterest.com${sourceUrl}`, {
    httpsAgent: AGENT,
    timeout: 15000,
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    validateStatus: () => true,
    maxRedirects: 5,
  });

  const setCookies = res.headers['set-cookie'] || [];
  const jar = {};
  for (const c of setCookies) {
    const [kv] = c.split(';');
    const i = kv.indexOf('=');
    if (i > 0) jar[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  }
  return jar;
}

function cookieString(jar) {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function fetchPage(query, jar, bookmark) {
  const sourceUrl = `/search/pins/?q=${encodeURIComponent(query)}`;
  const options = { query, scope: 'pins' };
  if (bookmark) options.bookmarks = [bookmark];

  const data = encodeURIComponent(JSON.stringify({ options, context: {} }));
  const url =
    'https://www.pinterest.com/resource/BaseSearchResource/get/' +
    `?source_url=${encodeURIComponent(sourceUrl)}&data=${data}`;

  const res = await axios.get(url, {
    httpsAgent: AGENT,
    timeout: 15000,
    headers: {
      ...HEADERS,
      'x-pinterest-source-url': sourceUrl,
      Referer: 'https://www.pinterest.com/',
      Cookie: cookieString(jar),
    },
    validateStatus: () => true,
  });

  return res;
}

export async function search(query, page = 1) {
  try {
    page = Math.max(parseInt(page, 10) || 1, 1);
    const keyword = query.trim();
    if (!keyword) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request', page },
        { data: [] },
      ];
    }

    const jar = await getCookies(keyword);
    if (!jar.csrftoken) {
      return [
        { creator: 'Azén', status: 403, response: 'Forbidden', page },
        { data: [] },
      ];
    }

    let bookmark = null;
    const targetPage = page;

    for (let p = 1; p <= targetPage; p++) {
      await sleep(p === 1 ? 0 : 800 + Math.floor(Math.random() * 500));

      const res = await fetchPage(keyword, jar, bookmark);

      if (res.status !== 200) {
        return [
          {
            creator: 'Azén',
            status: res.status,
            response: HTTP_STATUS[res.status] ?? 'Unknown',
            page: p,
          },
          { data: [] },
        ];
      }

      const rr = res.data?.resource_response || {};
      if (rr.error || rr.status === 'failure') {
        return [
          {
            creator: 'Azén',
            status: 400,
            response: rr.error?.message || 'API Error',
            page: p,
          },
          { data: [] },
        ];
      }

      const results = rr.data?.results || [];
      bookmark = rr.bookmark || null;

      if (p === targetPage) {
        const pins = results.map((item) => {
          const orig = item.images?.orig || {};
          const id = item.id || item.node_id;
          return {
            id,
            image: orig.url || null,
            width: orig.width || null,
            height: orig.height || null,
            dominantColor: item.dominant_color || null,
            pinUrl: id ? `https://www.pinterest.com/pin/${id}/` : null,
          };
        });

        return [
          { creator: 'Azén', status: 200, response: 'OK', page },
          { data: pins },
        ];
      }

      if (!bookmark || bookmark === '-end-') {
        return [
          { creator: 'Azén', status: 200, response: 'OK', page },
          { data: [] },
        ];
      }
    }

    return [
      { creator: 'Azén', status: 200, response: 'OK', page },
      { data: [] },
    ];
  } catch (err) {
    const status = err.response?.status ?? 500;
    return [
      {
        creator: 'Azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
        page,
      },
      { data: [] },
    ];
  }
}
