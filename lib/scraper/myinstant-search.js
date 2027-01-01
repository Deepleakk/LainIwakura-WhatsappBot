/**
 * Name: myinstant-search
 * Creator: Azén
 * Description: Search instant sound buttons on Myinstants by keyword
 * Date: 2026-10-18
 * Tools/Library: Nodejs/axios,cheerio
 **/

import axios from 'axios';
import * as cheerio from 'cheerio';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const BASE_URL = 'https://www.myinstants.com';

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
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Each sound card: <div class="instant"> with button onclick="play('/media/sounds/x.mp3', ...)
// and <a class="instant-link" href="/en/instant/<slug>/">Name</a>
function parseResults(html) {
  const $ = cheerio.load(html);
  const results = [];

  $('div.instant').each((_, el) => {
    const button = $(el).find('button.small-button').attr('onclick') || '';
    const mp3Path = button.match(/play\('([^']+)'/)?.[1] || '';
    if (!mp3Path) return;

    const link = $(el).find('a.instant-link').first();
    const name = link.text().trim();
    const href = link.attr('href') || '';

    const color =
      $(el)
        .find('.circle')
        .attr('style')
        ?.match(/background-color:\s*(#[0-9a-fA-F]+)/)?.[1] || null;

    results.push({
      name,
      url: href ? new URL(href, BASE_URL).href : null,
      mp3: new URL(mp3Path, BASE_URL).href,
      color,
    });
  });

  return results;
}

export async function search(query) {
  try {
    if (!query || typeof query !== 'string' || !query.trim()) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request' },
        { data: [] },
      ];
    }

    const keyword = query.trim();

    const res = await axios.get(`${BASE_URL}/en/search/`, {
      httpsAgent: AGENT,
      timeout: 20000,
      headers: HEADERS,
      params: { name: keyword },
      validateStatus: () => true,
    });

    if (res.status !== 200) {
      return [
        {
          creator: 'Azén',
          status: res.status,
          response: HTTP_STATUS[res.status] ?? 'Unknown',
        },
        { data: [] },
      ];
    }

    // Random delay to stay polite
    await sleep(300 + Math.random() * 700);

    const results = parseResults(res.data);

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      { data: results },
    ];
  } catch (err) {
    const status = err.response?.status ?? 500;
    return [
      {
        creator: 'Azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
      },
      { data: [] },
    ];
  }
}
