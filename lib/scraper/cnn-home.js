/**
 * Name: cnn-home
 * Creator: Azén
 * Description: Fetch latest CNN Indonesia homepage news feed via official JSON API (title, url, category, date, summary) with pagination
 * Date: 2026-10-12
 * Tools: axios
 * Library: Nodejs
 **/

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

// Force IPv4 — Node's happy-eyeballs (IPv6-first) times out against
// some hosts inside proot; curl/IPv4 works fine.
const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });

const API_URL = 'https://www.cnnindonesia.com/api/v3/search/';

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

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetch latest CNN Indonesia news (homepage feed, newest first).
 * @param {number} [page=1] - result page (10 items per page)
 * @returns {Promise<Array>} [meta, { data }] per scraper convention
 */
export async function home(page = 1) {
  try {
    page = Math.max(1, Number(page) || 1);
    const limit = 10;
    await delay(300 + Math.floor(Math.random() * 400));

    const { data: res, status } = await axios.get(API_URL, {
      params: {
        idtype: 1,
        start: (page - 1) * limit,
        limit,
        pageType: 'search',
      },
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'application/json',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
        Referer: 'https://www.cnnindonesia.com/',
      },
      timeout: 30000,
      httpsAgent: AGENT,
      validateStatus: () => true,
    });

    // API returns status:"failed" + total:0 when nothing matches — that's 404, not an error
    if (status !== 200) {
      return [
        {
          creator: 'Azén',
          status,
          response: HTTP_STATUS[status] ?? 'Unknown',
          page,
        },
        {
          data: [],
        },
      ];
    }
    if (res?.status !== 'success') {
      const notFound = Number(res?.total) === 0 || (res?.data || []).length === 0;
      return [
        {
          creator: 'Azén',
          status: notFound ? 404 : 500,
          response: notFound ? 'Not Found' : 'Internal Server Error',
          page,
        },
        {
          data: [],
        },
      ];
    }

    const total = Number(res.total) || 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const data = (res.data || []).map((it) => ({
      title: it.strjudul || null,
      url: it.url || (it.articleUrl ? 'https://www.cnnindonesia.com' + it.articleUrl : null),
      kategori: it.strnmkanal || null,
      tanggal: it.dtnewsdate || it.datecreated || null,
      ringkasan: it.strringkasan || null,
    }));

    if (!data.length) {
      return [
        {
          creator: 'Azén',
          status: 404,
          response: 'Not Found',
          page,
        },
        {
          data: [],
        },
      ];
    }

    return [
      {
        creator: 'Azén',
        status: 200,
        response: 'OK',
        page,
        totalPages,
        total,
      },
      {
        data,
      },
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
      {
        data: [],
      },
    ];
  }
}

/**
 * Ambil gambar utama artikel dari tag `og:image` (buat thumbnail kartu produk).
 * CNN API nggak nyediain gambar, jadi harus dari halaman artikelnya.
 * @param {string} url
 * @returns {Promise<string|null>}
 */
export async function ogImage(url) {
    try {
        const { data } = await axios.get(url, {
            timeout: 12000,
            headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124 Safari/537.36' }
        })
        const html = String(data)
        const m = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html)
            || /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html)
        return m ? m[1] : null
    } catch { return null }
}
