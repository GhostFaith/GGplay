'use strict';

const axios = require('axios');
const crypto = require('crypto');
const { createSignedProxyParams } = require('../security');
const { formatStreamCard } = require('../languages');

const HOST_POOL = [
  'https://api3.aoneroom.com',
  'https://api5.aoneroom.com',
  'https://api6.aoneroom.com'
];

const TOKEN_URL = 'https://apig.inmoviebox.com/wefeed-mobile-bff/tab/ranking-list?tabId=0&categoryType=4516404531735022304&page=1&perPage=1';
const KEY_B64 = 'NzZpUmwwN3MweFNOOWpxbUVXQXQ3OUVCSlp1bElRSXNWNjRGWnIyTw==';
const SECRET_KEY = Buffer.from(Buffer.from(KEY_B64, 'base64').toString('utf8'), 'base64');
const MOVIEBOX_UA = 'com.community.mbox.in/50020130 (Linux; U; Android 14; en_US; Pixel 8; Build/UD1A.230803.041; Cronet/145.0.7582.0)';

let deviceId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
let cachedToken = null;
let tokenExpiresAt = 0;

function md5(data) {
  return crypto.createHash('md5').update(data).digest('hex');
}

function hmacMd5(key, data) {
  return crypto.createHmac('md5', key).update(data).digest('base64');
}

function generateXClientToken(timestamp) {
  const ts = (timestamp || Date.now()).toString();
  const reversed = ts.split('').reverse().join('');
  return `${ts},${md5(reversed)}`;
}

function buildCanonicalString(method, accept, contentType, url, body, timestamp) {
  let path = '';
  let query = '';
  try {
    const urlObj = new URL(url);
    path = urlObj.pathname;
    const params = Array.from(urlObj.searchParams.keys()).sort();
    if (params.length > 0) {
      query = params.map(key => {
        const values = urlObj.searchParams.getAll(key);
        return values.map(val => `${key}=${val}`).join('&');
      }).join('&');
    }
  } catch (e) {
    path = url.replace(/https?:\/\/[^\/]+/, '');
  }
  const canonicalUrl = query ? `${path}?${query}` : path;
  let bodyHash = '';
  let bodyLength = '';
  if (body) {
    const bodyBuf = Buffer.from(body, 'utf8');
    bodyHash = md5(bodyBuf);
    bodyLength = bodyBuf.length.toString();
  }
  return `${method.toUpperCase()}\n${accept || ''}\n${contentType || ''}\n${bodyLength}\n${timestamp}\n${bodyHash}\n${canonicalUrl}`;
}

function generateXTrSignature(method, accept, contentType, url, body, timestamp) {
  const canonical = buildCanonicalString(method, accept, contentType, url, body, timestamp);
  const sig = hmacMd5(SECRET_KEY, canonical);
  return `${timestamp}|2|${sig}`;
}

function parseJwtExpiry(token) {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return 0;
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const json = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    return (json.exp ? json.exp * 1000 : 0);
  } catch (e) {
    return 0;
  }
}

async function requestMB(method, urlPathOrFull, body = null, customHeaders = {}, isTokenFetch = false) {
  const isFullUrl = urlPathOrFull.startsWith('http');
  const path = isFullUrl ? urlPathOrFull : `${HOST_POOL[0]}${urlPathOrFull}`;

  const ts = Date.now();
  const contentType = body ? 'application/json; charset=utf-8' : 'application/json';
  const accept = 'application/json';
  const xClientToken = generateXClientToken(ts);
  const xTrSignature = generateXTrSignature(method, accept, contentType, path, body, ts);

  const xClientInfo = JSON.stringify({
    package_name: 'com.community.mbox.in',
    version_name: '4.0.03.0920.03',
    version_code: 50020130,
    os: 'android',
    os_version: '14',
    device_id: deviceId,
    brand: 'google',
    model: 'Pixel 8',
    system_language: 'en',
    net: 'NETWORK_WIFI',
    region: 'US',
    timezone: 'America/New_York'
  });

  const headers = {
    'Accept': accept,
    'Content-Type': contentType,
    'x-client-token': xClientToken,
    'x-tr-signature': xTrSignature,
    'User-Agent': MOVIEBOX_UA,
    'x-client-info': xClientInfo,
    'x-client-status': '0',
    ...customHeaders
  };

  if (!isTokenFetch) {
    const token = await getCachedToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  const hosts = isFullUrl ? [new URL(urlPathOrFull).origin] : HOST_POOL;

  for (const host of hosts) {
    try {
      const targetUrl = isFullUrl ? urlPathOrFull : `${host}${urlPathOrFull}`;
      const reqConfig = {
        method,
        url: targetUrl,
        headers,
        timeout: 6000,
        validateStatus: s => s < 500
      };
      if (body) reqConfig.data = body;

      const res = await axios(reqConfig);

      if (res.headers && res.headers['x-user']) {
        try {
          const u = JSON.parse(res.headers['x-user']);
          if (u.token) {
            cachedToken = u.token;
            tokenExpiresAt = parseJwtExpiry(u.token);
          }
        } catch (e) {}
      }

      if (res.status === 200 && res.data) {
        return res.data;
      }
    } catch (err) {
      // Try next host in pool on connection failure
    }
  }

  return null;
}

async function getCachedToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 300000) {
    return cachedToken;
  }

  try {
    const res = await requestMB('GET', TOKEN_URL, null, {}, true);
    if (cachedToken) return cachedToken;
  } catch (e) {}

  return cachedToken;
}

function normalizeTitle(s) {
  if (!s) return '';
  return String(s)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(dub|dubbed|hd|4k|hindi|tamil|telugu|dual audio)\b/gi, ' ')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findBestSubject(subjects, targetTitle, targetYear, isTv) {
  if (!Array.isArray(subjects) || subjects.length === 0) return null;
  const targetType = isTv ? 2 : 1;
  const normTarget = normalizeTitle(targetTitle);

  let bestMatch = null;
  let bestScore = -1;

  for (const s of subjects) {
    if (s.subjectType !== targetType) continue;
    const norm = normalizeTitle(s.title);
    const yr = s.year || (s.releaseDate ? s.releaseDate.substring(0, 4) : '');

    let score = 0;
    if (norm === normTarget) {
      score += 60;
    } else if (norm.includes(normTarget) || normTarget.includes(norm)) {
      score += 30;
    }

    if (targetYear && yr && String(targetYear) === String(yr)) {
      score += 40;
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = s;
    }
  }

  return bestScore >= 30 ? bestMatch : null;
}

async function fetchCaptions(subjectId, resourceId, episode = 0) {
  try {
    const res = await requestMB('GET', `/wefeed-mobile-bff/subject-api/get-ext-captions?subjectId=${subjectId}&resourceId=${resourceId}&episode=${episode}`);
    const extList = res?.data?.extCaptions || res?.data?.data?.extCaptions;
    if (Array.isArray(extList) && extList.length > 0) {
      return extList
        .filter(c => c && c.url && typeof c.url === 'string')
        .map(c => ({
          id: String(c.id || c.lan || 'sub'),
          lang: c.lanName || c.lan || 'English',
          label: c.lanName || c.lan || 'English',
          url: c.url
        }));
    }
  } catch (e) {}
  return [];
}

/**
 * MovieBox HTTP Stream Provider
 * High-speed direct MP4/HLS streams with multi-resolution (1080p, 720p, 480p, 360p)
 * and multi-language subtitles.
 */
async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  if (!title && !imdbId) return [];

  const isTv = (type === 'series' || type === 'tv' || Boolean(season));
  const queryTitle = title || imdbId;

  try {
    // 1. Search for media title
    const searchBody = JSON.stringify({ page: 1, perPage: 10, keyword: queryTitle, restrictKid: 1 });
    const searchRes = await requestMB('POST', '/wefeed-mobile-bff/subject-api/search/v2', searchBody);

    let subjects = [];
    const results = searchRes?.data?.results || [];
    results.forEach(g => {
      if (Array.isArray(g.subjects)) {
        subjects = subjects.concat(g.subjects);
      }
    });

    let bestSubject = findBestSubject(subjects, queryTitle, year, isTv);
    if (!bestSubject) return [];

    // 2. Fetch media details
    const detailRes = await requestMB('GET', `/wefeed-mobile-bff/subject-api/get?subjectId=${bestSubject.subjectId}`);
    const subjectData = detailRes?.data || detailRes?.data?.data || {};

    // Collect candidate subjects (original + dubs)
    const candidates = [{ id: bestSubject.subjectId, audio: '🔊 Audio: English (Original)' }];
    if (Array.isArray(subjectData.dubs)) {
      for (const dub of subjectData.dubs) {
        if (dub.subjectId && String(dub.subjectId) !== String(bestSubject.subjectId)) {
          let langName = dub.lanName || 'Dub';
          if (dub.lanCode === 'ptbr' || langName.toLowerCase().includes('ptbr')) {
            langName = 'Português';
          }
          candidates.push({
            id: dub.subjectId,
            audio: `🔊 Audio: ${langName}`
          });
        }
      }
    }

    const streams = [];
    const seenUrls = new Set();

    // 3. Extract streams from resourceDetectors across candidate audio versions
    for (const cand of candidates.slice(0, 3)) {
      let candData = subjectData;
      if (cand.id !== bestSubject.subjectId) {
        const dRes = await requestMB('GET', `/wefeed-mobile-bff/subject-api/get?subjectId=${cand.id}`);
        candData = dRes?.data || dRes?.data?.data || {};
      }

      const detectors = candData.resourceDetectors || [];
      for (const d of detectors) {
        if (!Array.isArray(d.resolutionList)) continue;

        for (const item of d.resolutionList) {
          if (!item || !item.resourceLink) continue;

          // Target episode filter for TV series
          if (isTv) {
            const itemSe = item.se != null ? Number(item.se) : null;
            const itemEp = item.ep != null ? Number(item.ep) : Number(item.episode);
            const targetSe = season ? Number(season) : 1;
            const targetEp = episode ? Number(episode) : 1;

            if (itemSe != null && itemSe !== targetSe) continue;
            if (itemEp != null && itemEp !== targetEp) continue;
          }

          // Anti-trap filter: discard short 23-second promo/preview clips
          const rawLink = item.resourceLink;
          if (rawLink.includes('80da52722ee7de7a4303290af6783424') || rawLink.includes('/other/2026/10/10/') || rawLink.includes('/other/2026/09/')) {
            continue;
          }
          if (item.size && Number(item.size) < 15000000) {
            continue;
          }
          if (item.duration && Number(item.duration) < 60) {
            continue;
          }

          if (seenUrls.has(rawLink)) continue;
          seenUrls.add(rawLink);

          // Subtitles
          const subs = await fetchCaptions(cand.id, item.resourceId || '0', isTv ? (episode || 1) : 0);

          // Resolution mapping
          const resNum = Number(item.resolution) || 1080;
          let quality = '1080';
          if (resNum >= 2160) quality = '4k';
          else if (resNum >= 1080) quality = '1080';
          else if (resNum >= 720) quality = '720';
          else quality = '480';

          // Proxy via segment/stream proxy for User-Agent integrity and seamless Range playback
          const signed = createSignedProxyParams(rawLink, '');
          const proxyUrl = `${serverUrl}/hls/segment.ts?url=${encodeURIComponent(signed.url)}&referer=&exp=${signed.exp}&sig=${signed.sig}`;

          const card = formatStreamCard({
            quality,
            isFastLoad: true,
            streamType: 'Direct HTTP Stream',
            audio: cand.audio,
            subCount: subs.length,
            provider: 'MovieBox'
          });

          streams.push({
            name: card.name,
            title: card.title,
            url: proxyUrl,
            subtitles: subs.length > 0 ? subs : undefined,
            behaviorHints: {
              notWebReady: false,
              proxyHeaders: {
                request: {
                  'User-Agent': MOVIEBOX_UA
                }
              }
            }
          });
        }
      }
    }

    return streams;
  } catch (err) {
    return [];
  }
}

module.exports = {
  name: 'MovieBox',
  getStreams
};
