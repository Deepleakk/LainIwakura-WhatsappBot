/**
 * Name: otakudesu-search
 * Creator: azén
 * Description: Cari anime di ww2.otakudesu.biz (judul, url, poster, jumlah episode, rating)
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
 * @param {string} query
 * @returns {Promise<[{creator:string,status:number,response:string,error?:string},{data:object[]}]>}
 */
export async function search(query) {
  try {
    if (typeof query !== 'string' || !query.trim()) {
      return [
        {
          creator: 'azén',
          status: 400,
          response: HTTP_STATUS[400],
          error: 'ERROR 400 Bad Request: query kosong',
        },
        {
          data: [],
        },
      ];
    }

    await delay(Math.floor(Math.random() * 400) + 200);

    const url = `${BASE_URL}/?s=${encodeURIComponent(query.trim())}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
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
          error: `ERROR ${status} ${HTTP_STATUS[status] ?? 'Unknown'}: pencarian gagal`,
        },
        {
          data: [],
        },
      ];
    }

    const $ = cheerio.load(html);
    const results = [];

    $('a.ot-k').each((_, el) => {
      const card = $(el);
      const href = card.attr('href') || '';
      if (!/\/anime\//.test(href)) return;

      const title = decode(card.find('.ot-k-j').text());
      if (!title) return;

      const strip = decode(card.find('.ot-k-strip').text());
      const badge = decode(card.find('.ot-k-bdg').text());
      const episode = Number((strip.match(/(\d+)/) || [])[1]) || null;
      const rating = Number((badge.match(/([\d.]+)/) || [])[1]) || null;

      results.push({
        title,
        url: href,
        poster: card.find('img').attr('src') || '',
        episode,
        rating,
      });
    });

    return [
      {
        creator: 'azén',
        status: 200,
        response: HTTP_STATUS[200],
      },
      {
        data: results,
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
