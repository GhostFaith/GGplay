'use strict';

const axios = require('axios');
const { createSignedProxyParams } = require('../security');

const ENC_DEC_API = 'https://enc-dec.app/api/dec-videasy';
const WECOLLEGE_BASE = 'https://api.wecollege.net';
const REFERER = 'https://vidy.st/';

const HEADERS = {
  'Accept': '*/*',
  'Origin': 'https://vidy.st',
  'Referer': REFERER,
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'
};

// Candidate servers prioritized by speed, low latency, and 4K UHD availability
const CANDIDATE_SERVERS = ['dallas', 'phoenix', 'miami', 'oakland', 'atlanta', 'reno', 'seattle', 'vegas'];

/**
 * Queries a single Videasy server
 */
async function queryVideasyServer(server, { type, imdbId, tmdbId, title, year, season, episode, seed }) {
  const encTitle = encodeURIComponent(encodeURIComponent(title || 'Media'));
  const isTv = type === 'series' || type === 'tv';
  const enc = '2';

  const sourceUrl = isTv
    ? `${WECOLLEGE_BASE}/${server}/sources?title=${encTitle}&mediaType=tv&year=${year || ''}&episodeId=${episode || 1}&seasonId=${season || 1}&tmdbId=${tmdbId}&imdbId=${imdbId || ''}&enc=${enc}&seed=${seed}`
    : `${WECOLLEGE_BASE}/${server}/sources?title=${encTitle}&mediaType=movie&year=${year || ''}&tmdbId=${tmdbId}&imdbId=${imdbId || ''}&enc=${enc}&seed=${seed}`;

  try {
    const sourceRes = await axios.get(sourceUrl, {
      headers: HEADERS,
      timeout: 3500,
      validateStatus: s => s === 200
    });

    if (!sourceRes.data || typeof sourceRes.data !== 'string') {
      return null;
    }

    const decRes = await axios.post(ENC_DEC_API, {
      text: sourceRes.data,
      id: String(tmdbId),
      seed: seed
    }, {
      timeout: 3500,
      validateStatus: s => s === 200
    });

    if (!decRes.data || decRes.data.status !== 200 || !decRes.data.result) {
      return null;
    }

    return {
      server,
      data: decRes.data.result
    };
  } catch (e) {
    return null;
  }
}

/**
 * Videasy HTTP Stream Provider
 * Multi-server querying with automated fallback (Atlanta, Phoenix, Oakland, Dallas, Reno).
 * High performance, zero Cloudflare challenge issues on datacenter IPs.
 * Full support for 4K UHD (2160p), 1080p Full HD, 720p HD, and multi-language subtitles.
 */
async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  if (!tmdbId) {
    return [];
  }

  try {
    // 1. Fetch ephemeral seed
    const seedRes = await axios.get(`${WECOLLEGE_BASE}/seed?mediaId=${encodeURIComponent(String(tmdbId))}`, {
      headers: HEADERS,
      timeout: 3000,
      validateStatus: s => s === 200
    });

    const seed = seedRes.data && seedRes.data.seed;
    if (!seed) {
      return [];
    }

    // 2. Query prioritized servers in parallel (Miami 4K, Atlanta 1080p, Phoenix, Oakland subs, Dallas)
    const activeCandidates = CANDIDATE_SERVERS.slice(0, 5);
    const serverResponses = await Promise.all(
      activeCandidates.map(srv => queryVideasyServer(srv, { type, imdbId, tmdbId, title, year, season, episode, seed }))
    );

    const validResults = serverResponses.filter(Boolean);
    if (!validResults.length) {
      // Fallback: try remaining servers if first batch failed
      const remainingCandidates = CANDIDATE_SERVERS.slice(5);
      const remainingResponses = await Promise.all(
        remainingCandidates.map(srv => queryVideasyServer(srv, { type, imdbId, tmdbId, title, year, season, episode, seed }))
      );
      validResults.push(...remainingResponses.filter(Boolean));
    }

    if (!validResults.length) {
      return [];
    }

    // 3. Collect all subtitles across all responding servers
    const sharedSubs = [];
    const seenSubLangs = new Set();
    for (const res of validResults) {
      if (Array.isArray(res.data.subtitles)) {
        for (const sub of res.data.subtitles) {
          if (sub && sub.url && !seenSubLangs.has(sub.language || sub.lang)) {
            seenSubLangs.add(sub.language || sub.lang);
            sharedSubs.push({
              id: sub.lang || sub.language || 'sub',
              lang: sub.language || sub.lang || 'English',
              label: sub.label || sub.language || sub.lang || 'English',
              url: sub.url,
              referer: REFERER
            });
          }
        }
      }
    }

    const subTag = sharedSubs.length > 0 ? ' • Multi-Sub' : '';
    const baseProxy = `${serverUrl}/hls/manifest.m3u8`;
    const results = [];
    const seenUrls = new Set();

    // 4. Build stream entries
    for (const item of validResults) {
      const serverName = item.server.charAt(0).toUpperCase() + item.server.slice(1);
      const { sources, playlist } = item.data;

      if (Array.isArray(sources)) {
        for (const s of sources) {
          if (!s || !s.url || seenUrls.has(s.url)) continue;
          seenUrls.add(s.url);

          const signed = createSignedProxyParams(s.url, REFERER);
          const proxyUrl = `${baseProxy}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
          const q = String(s.quality || '').toLowerCase();

          const isFast = (item.server === 'dallas' || item.server === 'phoenix' || item.server === 'miami');
          const speedPrefix = isFast ? '⚡ Fast Load • ' : '';

          let titleStr = `🌐 ${s.quality || 'HD'} [Videasy • ${serverName}]\nDirect HLS Stream${subTag}`;
          if (q.includes('2160') || q.includes('4k')) {
            titleStr = `🌟 4K Ultra HD (2160p) [Videasy • ${serverName}]\nDirect HLS Stream${subTag}`;
          } else if (q.includes('1080')) {
            titleStr = `${speedPrefix}🌐 1080p Full HD [Videasy • ${serverName}]\nDirect HLS Stream${subTag}`;
          } else if (q.includes('720')) {
            titleStr = `${speedPrefix}🌐 720p HD [Videasy • ${serverName}]\nDirect HLS Stream${subTag}`;
          } else if (q.includes('auto')) {
            titleStr = `${speedPrefix}⚡ Auto Adaptive (1080p) [Videasy • ${serverName}]\nMulti-Quality HLS Stream${subTag}`;
          }

          results.push({
            name: 'GGplay',
            title: titleStr,
            url: proxyUrl,
            subtitles: sharedSubs.length > 0 ? sharedSubs : undefined,
            behaviorHints: {
              notWebReady: true,
              proxyHeaders: {
                request: {
                  'Referer': REFERER,
                  'Origin': 'https://vidy.st',
                  'User-Agent': HEADERS['User-Agent']
                }
              }
            }
          });
        }
      }

      if (playlist && typeof playlist === 'string' && playlist.startsWith('http') && !seenUrls.has(playlist)) {
        seenUrls.add(playlist);
        const signed = createSignedProxyParams(playlist, REFERER);
        const proxyUrl = `${baseProxy}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;

        results.push({
          name: 'GGplay',
          title: `⚡ Auto Adaptive (1080p) [Videasy • ${serverName}]\nMulti-Quality Stream${subTag}`,
          url: proxyUrl,
          subtitles: sharedSubs.length > 0 ? sharedSubs : undefined,
          behaviorHints: {
            notWebReady: true,
            proxyHeaders: {
              request: {
                'Referer': REFERER,
                'Origin': 'https://vidy.st',
                'User-Agent': HEADERS['User-Agent']
              }
            }
          }
        });
      }
    }

    return results;
  } catch (err) {
    return [];
  }
}

module.exports = {
  name: 'Videasy',
  getStreams
};
