/**
 * Name: kompas-search
 * Creator: Azén
 * Description: Search news articles on Kompas via search.kompas.com (title, link, category, date, lead) with pagination
 * Date: 2026-10-12
 * Tools: axios, cheerio
 * Library: Nodejs
 **/

import axios from 'axios';
import * as cheerio from 'cheerio';
import { Agent as HttpsAgent } from 'node:https';

// Force IPv4 — Node's happy-eyeballs (IPv6-first) times out against
// some hosts inside proot; curl/IPv4 works fine.
const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });

const SEARCH_URL = 'https://search.kompas.com/search';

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
 * Search Kompas news.
 * @param {string} query - search keyword
 * @param {number} [page=1] - result page
 * @returns {Promise<Array>} [meta, { data }] per scraper convention
 */
export async function search(query, page = 1) {
  try {
    if (!query || typeof query !== 'string' || !query.trim()) {
      return [
        {
          creator: 'Azén',
          status: 400,
          response: 'Bad Request',
          page,
        },
        {
          data: [],
        },
      ];
    }

    page = Math.max(1, Number(page) || 1);
    await delay(300 + Math.floor(Math.random() * 400));

    const { data: html, status } = await axios.get(SEARCH_URL, {
      params: { q: query.trim(), page },
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
      timeout: 30000,
      httpsAgent: AGENT,
      validateStatus: () => true,
    });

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

    const $ = cheerio.load(html);
    const data = [];

    $('.articleItem').each((_, el) => {
      const item = $(el);
      const link = item.find('a.article-link').first();
      const url = link.attr('href') || null;
      const title =
        link.find('h2.articleTitle').text().trim() ||
        item.find('h2.articleTitle').text().trim() ||
        null;
      if (!url || !title) return;
      data.push({
        title,
        url,
        kategori: item.find('.articlePost-subtitle').first().text().trim() || null,
        tanggal: item.find('.articlePost-date').first().text().trim() || null,
        lead: item.find('.articleLead p').first().text().trim() || null,
      });
    });

    // total pages from pagination links (data-ci-pagination-page)
    let totalPages = 1;
    $('a[data-ci-pagination-page]').each((_, el) => {
      const n = Number($(el).attr('data-ci-pagination-page'));
      if (Number.isFinite(n) && n > totalPages) totalPages = n;
    });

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
