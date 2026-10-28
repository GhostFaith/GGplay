'use strict';

const axios = require('axios');
const { createSignedProxyParams } = require('../security');
const { parseAudioTracks, formatAudioTag, formatStreamCard } = require('../languages');

const ENC_DEC_ENC = 'https://enc-dec.app/api/enc-cinejoy';
const ENC_DEC_DEC = 'https://enc-dec.app/api/dec-cinejoy';
const WING_BASE = 'https://api.wing.st';
const REFERER = 'https://cinejoy.pk/';

const HEADERS = {
  'Accept': '*/*',
  'Origin': 'https://cinejoy.pk',
  'Referer': REFERER,
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'
};

/**
 * Parses HLS Master Playlist to discover individual renditions (1080p, 720p, etc.)
 */
function parseMasterPlaylist(m3u8Text, masterUrl) {
  const renditions = [];
  const lines = m3u8Text.split('\n');
  const baseUrl = new URL(masterUrl);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const resMatch = line.match(/RESOLUTION=(\d+x\d+)/i);
      const nameMatch = line.match(/NAME=["']?([^"',\s]+)["']?/i);
      const resolution = resMatch ? resMatch[1] : null;

      let height = 'Auto';
      if (resolution) {
        height = resolution.split('x')[1] + 'p';
      } else if (nameMatch) {
        height = nameMatch[1];
      }

      for (let j = i + 1; j < lines.length; j++) {
        const nextLine = lines[j].trim();
        if (nextLine && !nextLine.startsWith('#')) {
          let renditionUrl = nextLine;
          if (!renditionUrl.startsWith('http')) {
            renditionUrl = new URL(renditionUrl, baseUrl).href;
          }
          renditions.push({
            quality: height,
            resolution: resolution || height,
            url: renditionUrl
          });
          i = j;
          break;
        }
      }
    }
  }

  return renditions;
}

/**
 * Resolves streams for a single Cinejoy server
 */
async function queryServer(server, { type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  const isTv = type === 'series' || type === 'tv';
  const mediaType = isTv ? 'series' : 'movie';
  const encTitle = encodeURIComponent(title || 'Media');
  const serverName = server.name;

  const wingUrl = isTv
    ? `${WING_BASE}/?title=${encTitle}&type=${mediaType}&year=${year || ''}&imdb=${imdbId || ''}&tmdb=${tmdbId || ''}&server=${encodeURIComponent(serverName)}&season=${season || 1}&episode=${episode || 1}`
    : `${WING_BASE}/?title=${encTitle}&type=${mediaType}&year=${year || ''}&imdb=${imdbId || ''}&tmdb=${tmdbId || ''}&server=${encodeURIComponent(serverName)}`;

  try {
    // 1. Encrypt URL
    const encRes = await axios.get(`${ENC_DEC_ENC}?url=${encodeURIComponent(wingUrl)}`, {
      timeout: 4500,
      validateStatus: s => s < 500
    });

    if (!encRes.data || !encRes.data.result) {
      return [];
    }

    const { data: encData, state } = encRes.data.result;
    const bodyBuf = Buffer.from(encData, 'base64url');

    // 2. Post challenge payload to wing gateway
    const gRes = await axios.post(`${WING_BASE}/g`, bodyBuf, {
      headers: {
        ...HEADERS,
        'Content-Type': 'application/octet-stream'
      },
      responseType: 'arraybuffer',
      timeout: 4500,
      validateStatus: s => s < 500
    });

    if (gRes.status !== 200 || !gRes.data) {
      return [];
    }

    // 3. Decrypt stream manifest
    const b64res = Buffer.from(gRes.data).toString('base64url');
    const decRes = await axios.post(ENC_DEC_DEC, {
      text: b64res,
      state
    }, {
      timeout: 4500,
      validateStatus: s => s < 500
    });

    if (!decRes.data || !decRes.data.result || !decRes.data.result.data) {
      return [];
    }

    const streamList = decRes.data.result.data.stream;
    if (!Array.isArray(streamList)) {
      return [];
    }

    const results = [];
    const baseProxy = `${serverUrl}/hls/manifest.m3u8`;

    for (const st of streamList) {
      if (!st || !st.playlist) continue;

      // Extract subtitles
      const subs = [];
      if (Array.isArray(st.captions)) {
        for (const cap of st.captions) {
          if (cap && cap.url) {
            subs.push({
              id: String(cap.id || cap.lang || cap.language || 'sub'),
              lang: cap.lang || cap.language || 'English',
              label: cap.label || cap.language || cap.lang || 'English',
              url: cap.url,
              referer: REFERER
            });
          }
        }
      }
      const subTag = subs.length > 0 ? ' • Multi-Sub' : '';

      // Try fetching master playlist to extract individual quality renditions and audio tracks
      let renditions = [];
      let masterPlaylistOk = false;
      let audioTracks = [];
      try {
        const plRes = await axios.get(st.playlist, {
          headers: HEADERS,
          timeout: 2500,
          responseType: 'text',
          validateStatus: s => s === 200
        });
        if (plRes.data && typeof plRes.data === 'string' && !plRes.data.includes('transcoding')) {
          renditions = parseMasterPlaylist(plRes.data, st.playlist);
          audioTracks = parseAudioTracks(plRes.data);
          masterPlaylistOk = true;

          // Sort renditions highest quality first (4K -> 1080p -> 720p -> 360p)
          renditions.sort((a, b) => {
            const hA = parseInt((a.quality || '').replace(/\D/g, '') || '0', 10);
            const hB = parseInt((b.quality || '').replace(/\D/g, '') || '0', 10);
            return hB - hA;
          });
        }
      } catch (e) {
        // Upstream playlist unavailable or transcoding
      }

      const audioBadge = formatAudioTag(audioTracks);

      // Add individual quality renditions (1080p Full HD, 720p HD, etc.)
      for (const item of renditions) {
        // If master playlist separates audio via EXT-X-MEDIA:TYPE=AUDIO, direct rendition URL is video-only.
        // Route through master playlist filtered to this resolution so client gets synchronized audio!
        const targetUrl = (audioTracks.length > 0 && st.playlist)
          ? `${st.playlist}#res=${item.resolution || item.quality}`
          : item.url;

        const signed = createSignedProxyParams(targetUrl, REFERER);
        const proxyUrl = `${baseProxy}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;

        const isFast = (serverName === 'Nebula');
        const card = formatStreamCard({
          quality: item.quality,
          isFastLoad: isFast,
          streamType: 'Direct HLS Stream',
          audio: audioBadge,
          subCount: subs.length,
          provider: 'Cinejoy',
          server: serverName
        });

        results.push({
          name: card.name,
          title: card.title,
          url: proxyUrl,
          subtitles: subs.length > 0 ? subs : undefined,
          behaviorHints: {
            notWebReady: true,
            proxyHeaders: {
              request: {
                'Referer': REFERER,
                'Origin': 'https://cinejoy.pk',
                'User-Agent': HEADERS['User-Agent']
              }
            }
          }
        });
      }

      // Add master Auto Adaptive / Multi-Quality playlist only if upstream is healthy
      if (masterPlaylistOk) {
        const hasRenditions = renditions.length > 0;
        const has4KRendition = renditions.some(r => r.quality.includes('2160') || r.quality.includes('4k'));
        const isMovie = (type === 'movie');
        const is4k = Boolean(server['4k'] && (isMovie || has4KRendition));

        // When individual renditions are extracted, master serves as Auto Adaptive Multi-Quality
        const streamQuality = hasRenditions ? 'auto' : (is4k ? '4k' : 'auto');
        const streamType = hasRenditions ? 'Multi-Quality HLS Stream' : (is4k ? 'Direct HLS Stream' : 'Multi-Quality HLS Stream');

        const signedMaster = createSignedProxyParams(st.playlist, REFERER);
        const masterProxyUrl = `${baseProxy}?url=${encodeURIComponent(signedMaster.url)}&referer=${encodeURIComponent(signedMaster.referer || '')}&exp=${signedMaster.exp}&sig=${signedMaster.sig}`;

        const isFast = (serverName === 'Nebula');
        const card = formatStreamCard({
          quality: streamQuality,
          isFastLoad: isFast,
          streamType: streamType,
          audio: audioBadge,
          subCount: subs.length,
          provider: 'Cinejoy',
          server: serverName
        });

        results.push({
          name: card.name,
          title: card.title,
          url: masterProxyUrl,
          subtitles: subs.length > 0 ? subs : undefined,
          behaviorHints: {
            notWebReady: true,
            proxyHeaders: {
              request: {
                'Referer': REFERER,
                'Origin': 'https://cinejoy.pk',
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

/**
 * Cinejoy HTTP Stream Provider
 * High-definition multi-CDN streams with 4K, 1080p Full HD, and Multi-Sub support.
 * Works reliably from datacenter/Vercel IPs.
 */
async function getStreams(query) {
  const { type, imdbId, tmdbId } = query;
  if (!tmdbId && !imdbId) {
    return [];
  }

  try {
    // 1. Fetch available streaming servers
    const srvRes = await axios.get(`${WING_BASE}/servers`, {
      headers: HEADERS,
      timeout: 4000,
      validateStatus: s => s < 500
    });

    const servers = (srvRes.data && srvRes.data.servers) || [];
    if (!servers.length) {
      return [];
    }

    // For movies: prioritize 4K server (Lisbon) first, then high-speed CDN (Nebula)
    // For series: prioritize high-speed CDN (Nebula) first, then Lisbon
    const isTv = (type === 'series' || type === 'tv');
    const priorityNames = isTv
      ? ['Nebula', 'Lisbon', 'secret', 'Solara', 'Athens']
      : ['Lisbon', 'Nebula', 'secret', 'Solara', 'Athens'];

    const candidates = [];
    for (const name of priorityNames) {
      const match = servers.find(s => s.name === name && s.status === 'ok');
      if (match) candidates.push(match);
      if (candidates.length >= 4) break; // Query top 4 servers in parallel for maximum coverage
    }
    if (!candidates.length && servers.length > 0) {
      candidates.push(servers[0]);
    }

    // Query candidate servers in parallel
    const serverResults = await Promise.all(
      candidates.map(s => queryServer(s, query))
    );

    return serverResults.flat();
  } catch (err) {
    return [];
  }
}

module.exports = {
  name: 'Cinejoy',
  getStreams
};
