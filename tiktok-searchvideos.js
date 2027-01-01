/**
 * Name: tiktok-searchvideos
 * Creator: Azén
 * Description: Search TikTok videos by keyword via /api/search/item/full/ with auto cookie
 * Date: 2026-10-09
 * Tools: axios, axios-cookiejar-support, tough-cookie
 * Library: Nodejs
 **/

import axios from 'axios';
import { wrapper } from 'axios-cookiejar-support';
import { CookieJar } from 'tough-cookie';

const BASE_URL = 'https://www.tiktok.com';
const SEARCH_ENDPOINT = '/api/search/item/full/';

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

const jar = new CookieJar();
const client = wrapper(
  axios.create({
    jar,
    withCredentials: true,
    timeout: 20000,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: 'https://www.tiktok.com',
    },
  })
);

let warmed = false;

/**
 * Warm session – ambil ttwid & cookie dasar
 */
async function warmSession() {
  if (warmed) return;

  await client.get(`${BASE_URL}/explore`, {
    headers: {
      Referer: 'https://www.tiktok.com/',
    },
  });

  try {
    await client.post(
      'https://mssdk-ttp2.tiktokw.us/web/report',
      {},
      {
        headers: {
          Referer: 'https://www.tiktok.com/',
          'Content-Type': 'application/json',
        },
      }
    );
  } catch (_) {
    // ignore
  }

  warmed = true;
  await delay(800);
}

/**
 * Search TikTok videos by keyword
 * @param {string} keyword
 * @param {number} [cursor=0]
 * @param {number} [count=20]
 * @returns {Promise<Array>}
 */
export async function searchVideos(keyword, cursor = 0, count = 20) {
  try {
    if (!keyword || typeof keyword !== 'string') {
      return [
        {
          creator: 'Azén',
          status: 400,
          response: 'Bad Request',
        },
        {
          data: [],
        },
      ];
    }

    await warmSession();

    const params = {
      keyword: keyword.trim(),
      count: Math.min(count, 20),
      cursor,
      offset: cursor,
      from_page: 'search',
      source: 'search_video',
      aid: 1988,
      app_language: 'en',
      app_name: 'tiktok_web',
      browser_language: 'en-US',
      browser_name: 'Mozilla',
      browser_online: true,
      browser_platform: 'Win32',
      browser_version:
        '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      channel: 'tiktok_web',
      cookie_enabled: true,
      device_platform: 'web_pc',
      focus_state: true,
      history_len: 2,
      is_fullscreen: false,
      is_page_visible: true,
      language: 'en',
      os: 'windows',
      region: 'US',
      screen_height: 1080,
      screen_width: 1920,
      tz_name: 'America/New_York',
      webcast_language: 'en',
    };

    const { data, status } = await client.get(`${BASE_URL}${SEARCH_ENDPOINT}`, {
      params,
      headers: {
        Referer: `https://www.tiktok.com/search?q=${encodeURIComponent(keyword)}`,
      },
    });

    const items = data?.item_list || data?.data || [];
    const results = items.map((item) => {
      const author = item.author || {};
      const stats = item.stats || {};
      const video = item.video || {};
      const music = item.music || {};

      return {
        id: item.id || null,
        desc: item.desc || null,
        createTime: item.createTime || null,
        author: {
          id: author.id || null,
          uniqueId: author.uniqueId || null,
          nickname: author.nickname || null,
          avatarThumb: author.avatarThumb || null,
          avatarMedium: author.avatarMedium || null,
          verified: author.verified || false,
          signature: author.signature || null,
        },
        stats: {
          diggCount: stats.diggCount || 0,
          shareCount: stats.shareCount || 0,
          commentCount: stats.commentCount || 0,
          playCount: stats.playCount || 0,
          collectCount: stats.collectCount || 0,
        },
        video: {
          id: video.id || null,
          cover: video.cover || null,
          dynamicCover: video.dynamicCover || null,
          playAddr: video.playAddr || null,
          downloadAddr: video.downloadAddr || null,
          duration: video.duration || null,
          width: video.width || null,
          height: video.height || null,
        },
        music: {
          id: music.id || null,
          title: music.title || null,
          authorName: music.authorName || null,
          playUrl: music.playUrl || null,
          coverLarge: music.coverLarge || null,
        },
        challenges: (item.challenges || []).map((c) => ({
          id: c.id || null,
          title: c.title || null,
        })),
        originalItem: item,
      };
    });

    // rate limit
    await delay(Math.floor(Math.random() * 2000) + 1200);

    return [
      {
        creator: 'Azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
        cursor: data?.cursor ?? cursor,
        hasMore: data?.has_more ?? false,
      },
      {
        data: results,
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
      {
        data: [],
      },
    ];
  }
}

