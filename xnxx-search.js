/**
 * Name: xnxx-search
 * Creator: Deepleakk
 * Description: Search videos on xnxx.com by keyword with pagination
 * Date: 2026-10-06
 **/

import axios from 'axios';
import * as cheerio from 'cheerio';
import { logError } from "./lib/handler/log.js"

const BASE_URL = 'https://www.xnxx.com';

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
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  Referer: 'https://www.xnxx.com/',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'same-origin',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1',
  'Cache-Control': 'max-age=0',
};

export async function search(query, page = 1) {
  try {
    const keyword = encodeURIComponent(query.trim());
    let url;
    if (page === 1) {
      url = BASE_URL + '/search/' + keyword;
    } else {
      url = BASE_URL + '/search/' + keyword + '/' + (page - 1);
    }

    console.log('Request URL:', url);

    const { data: html, status } = await axios.get(url, {
      headers: HEADERS,
      timeout: 15000,
      validateStatus: () => true,
    });

    if (status !== 200) {
      return [
        {
          creator: 'Deepleakk',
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
    const results = [];

    $('.thumb-block').each((_, el) => {
      const $el = $(el);

      if ($el.hasClass('thumb-cat')) return;

      const $titleLink = $el.find('.thumb-under a').first();
      const title = $titleLink.attr('title')?.trim() || $titleLink.text().trim() || null;
      const path = $titleLink.attr('href') || null;
      const urlVideo = path ? (path.startsWith('http') ? path : BASE_URL + path) : null;

      const thumbnail = $el.find('.thumb img').attr('src') || null;
      const uploader = $el.find('.uploader .name').text().trim() || null;

      const metaText = $el.find('.metadata').text().replace(/\s+/g, ' ').trim();

      let views = null;
      let rating = null;
      let duration = null;
      let quality = null;

      if (metaText) {
        const viewsMatch = metaText.match(/([\d.]+[KMB]?)/i);
        if (viewsMatch) views = viewsMatch[1];

        const ratingMatch = metaText.match(/(\d+%)/);
        if (ratingMatch) rating = ratingMatch[1];

        const durationMatch = metaText.match(/(\d+h\s*\d+min|\d+min|\d+h|\d+sec)/i);
        if (durationMatch) duration = durationMatch[1];

        const qualityMatch = metaText.match(/(360p|480p|720p|1080p|2160p|4K)/i);
        if (qualityMatch) quality = qualityMatch[1];
      }

      if (title && urlVideo) {
        results.push({
          title,
          url: urlVideo,
          thumbnail,
          duration,
          views,
          quality,
          rating,
          uploader,
        });
      }
    });

    return [
      {
        creator: 'Deepleakk',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
        page,
      },
      {
        data: results,
      },
    ];
  } catch (err) {
    logError('SCRAPER ERROR:', err.message);
    if (err.response) {
      logError('Status:', err.response.status);
    }
    const status = err.response?.status ?? 500;
    return [
      {
        creator: 'Deepleakk',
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
