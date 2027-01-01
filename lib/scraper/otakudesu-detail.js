/**
 * Name: otakudesu-detail
 * Creator: azén
 * Description: Detail anime + daftar episode dari ww2.otakudesu.biz
 * Date: 02-11-2026
 * Library: cheerio, node:fetch
 * Node: v22.23.3
 **/

import * as cheerio from 'cheerio';

const BASE_URL = 'https://ww2.otakudesu.biz';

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

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const decode = (value) =>
  String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCodePoint(Number(n));
      } catch {
        return '';
      }
    })
    .replace(/\s+/g, ' ')
    .trim();

/**
 * @param {string} animeUrl URL penuh https://ww2.otakudesu.biz/anime/<slug>/
 */
export async function detail(animeUrl) {
  try {
    if (typeof animeUrl !== 'string' || !animeUrl.includes('/anime/')) {
      return [
        {
          creator: 'azén',
          status: 400,
          response: HTTP_STATUS[400],
          error: 'ERROR 400 Bad Request: URL anime tidak valid',
        },
        {
          data: [],
        },
      ];
    }

    await delay(Math.floor(Math.random() * 400) + 200);

    const res = await fetch(animeUrl, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
        Referer: `${BASE_URL}/`,
      },
    });

    const status = res.status;
    const html = await res.text();

    if (status !== 200) {
      return [
        {
          creator: 'azén',
          status,
          response: HTTP_STATUS[status] ?? 'Unknown',
          error: `ERROR ${status} ${HTTP_STATUS[status] ?? 'Unknown'}: halaman anime gagal`,
        },
        {
          data: [],
        },
      ];
    }

    const $ = cheerio.load(html);
    const heading = decode($('h1.ot-h1').first().text()).replace(/\s*subtitle indonesia$/i, '');
    if (!heading) {
      return [
        {
          creator: 'azén',
          status: 404,
          response: HTTP_STATUS[404],
          error: 'ERROR 404 Not Found: anime tidak ketemu',
        },
        {
          data: [],
        },
      ];
    }

    const info = {};
    $('ul.ot-det-info li').each((_, li) => {
      const key = decode($(li).find('b').text()).toLowerCase();
      const val = decode($(li).find('span').text());
      if (key) info[key] = val;
    });

    const genres = [];
    $('.ot-gchip, .ot-genre-row a, a.ot-gchip').each((_, el) => {
      const t = decode($(el).text());
      if (t) genres.push(t);
    });

    const episodes = [];
    $('a.ot-ep').each((_, el) => {
      const row = $(el);
      const title = decode(row.find('span').first().text());
      const href = row.attr('href') || '';
      if (!href) return;
      const number = Number((title.match(/episode\s+(\d+)/i) || [])[1]) || null;
      episodes.push({
        episode: number,
        title,
        url: href,
      });
    });

    const poster = $('div.ot-det-po img').attr('src') || '';

    return [
      {
        creator: 'azén',
        status: 200,
        response: HTTP_STATUS[200],
      },
      {
        data: [
          {
            title: info.judul || heading,
            url: animeUrl,
            poster,
            total: Number(info.episode) || episodes.length,
            status: info.status || 'Unknown',
            studio: info.studio || 'Unknown',
            score: info.skor || info.score || 'N/A',
            duration: info.durasi ? `${info.durasi} dtk` : 'Unknown',
            genres,
            episodes,
          },
        ],
      },
    ];
  } catch (err) {
    const status = err?.status ?? 500;
    const response = HTTP_STATUS[status] ?? 'Unknown';
    return [
      {
        creator: 'azén',
        status,
        response,
        error: `ERROR ${status} ${response}: ${err?.message ?? 'An unexpected error occurred'}`,
      },
      {
        data: [],
      },
    ];
  }
}
