'use strict';

const axios = require('axios');
const { createSignedProxyParams } = require('../security');
const { parseAudioTracks, formatAudioTag, formatStreamCard } = require('../languages');

const VIX_BASE = 'https://vixsrc.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HEADERS = {
  'User-Agent': UA,
  'Accept': 'application/json, text/javascript, */*; q=0.01',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': VIX_BASE,
  'Origin': VIX_BASE
};

/**
 * Parses HLS Master Playlist to extract individual video rendition qualities.
 */
function parseMasterPlaylist(m3u8Text, masterUrl) {
  const renditions = [];
  const lines = m3u8Text.split('\n');
  const baseUrl = new URL(masterUrl);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const resMatch = line.match(/RESOLUTION=(\d+x\d+)/i);
      const resolution = resMatch ? resMatch[1] : null;
      let height = 'Auto';
      if (resolution) {
        height = resolution.split('x')[1] + 'p';
      }

      // Next non-empty line is the rendition URL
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
 * VixSrc HTTP Stream Provider
 */
async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  if (!tmdbId) {
    return [];
  }

  const preferredLang = process.env.PREFERRED_LANG || 'en';
  const apiUrl = type === 'series'
    ? `${VIX_BASE}/api/tv/${tmdbId}/${season}/${episode}`
    : `${VIX_BASE}/api/movie/${tmdbId}`;

  try {
    // 1. Fetch API response for embed src (with fast timeout so datacenter 403 fails fast)
    const apiRes = await axios.get(apiUrl, {
      headers: HEADERS,
      timeout: 4500,
      validateStatus: s => s < 400
    });

    if (apiRes.status !== 200 || !apiRes.data || !apiRes.data.src) {
      return [];
    }

    // 2. Fetch Embed HTML
    const embedUrl = apiRes.data.src.startsWith('http')
      ? apiRes.data.src
      : `${VIX_BASE}${apiRes.data.src}`;

    const embedRes = await axios.get(embedUrl, {
      headers: { ...HEADERS, 'Accept': 'text/html,application/xhtml+xml,*/*' },
      timeout: 5000,
      responseType: 'text',
      validateStatus: s => s < 400
    });

    if (embedRes.status !== 200 || typeof embedRes.data !== 'string') {
      return [];
    }

    const html = embedRes.data;

    // 3. Extract tokens & playlist url from embed HTML
    const token = html.match(/'token':\s*'([^']+)'/)?.[1] ||
                  html.match(/token["']\s*:\s*["']([^"']+)/)?.[1];
    const expires = html.match(/'expires':\s*'([^']+)'/)?.[1] ||
                    html.match(/expires["']\s*:\s*["']([^"']+)/)?.[1];
    const playlistBase = html.match(/url:\s*'([^']+)'/)?.[1] ||
                         html.match(/url["']\s*:\s*["']([^"']+)/)?.[1];

    if (!token || !expires || !playlistBase) {
      return [];
    }

    const sep = playlistBase.includes('?') ? '&' : '?';
    const masterUrl = `${playlistBase}${sep}token=${token}&expires=${expires}&h=1&lang=${encodeURIComponent(preferredLang)}`;

    // 4. Fetch Master Playlist to discover specific qualities and audio
    let renditions = [];
    let audioTracks = [];
    try {
      const m3u8Res = await axios.get(masterUrl, {
        headers: HEADERS,
        timeout: 4000,
        responseType: 'text'
      });
      if (m3u8Res.status === 200 && typeof m3u8Res.data === 'string') {
        renditions = parseMasterPlaylist(m3u8Res.data, masterUrl);
        audioTracks = parseAudioTracks(m3u8Res.data);

        // Sort renditions highest quality first (1080p -> 720p -> 480p)
        renditions.sort((a, b) => {
          const hA = parseInt((a.quality || '').replace(/\D/g, '') || '0', 10);
          const hB = parseInt((b.quality || '').replace(/\D/g, '') || '0', 10);
          return hB - hA;
        });
      }
    } catch (e) {
      // Fallback: master playlist still usable as auto quality
    }

    const audioBadge = formatAudioTag(audioTracks);

    const results = [];
    const baseProxy = `${serverUrl}/hls/manifest.m3u8`;

    // A) Master Auto Adaptive stream with security signature
    const signedMaster = createSignedProxyParams(masterUrl, embedUrl);
    const masterProxyUrl = `${baseProxy}?url=${encodeURIComponent(signedMaster.url)}&referer=${encodeURIComponent(signedMaster.referer || '')}&exp=${signedMaster.exp}&sig=${signedMaster.sig}`;

    const masterCard = formatStreamCard({
      quality: 'auto',
      isFastLoad: true,
      streamType: 'Multi-Quality HLS Stream',
      audio: audioBadge,
      subCount: 5,
      provider: 'VixSrc'
    });

    results.push({
      name: masterCard.name,
      title: masterCard.title,
      url: masterProxyUrl,
      behaviorHints: {
        notWebReady: false
      }
    });

    // B) Specific resolution streams if extracted
    for (const item of renditions) {
      // If master playlist separates audio via EXT-X-MEDIA:TYPE=AUDIO, direct rendition URL is video-only.
      // Route through master playlist filtered to this resolution so client gets synchronized audio!
      const targetUrl = (audioTracks.length > 0 && masterUrl)
        ? `${masterUrl}#res=${item.resolution || item.quality}`
        : item.url;

      const signedItem = createSignedProxyParams(targetUrl, embedUrl);
      const renditionProxyUrl = `${baseProxy}?url=${encodeURIComponent(signedItem.url)}&referer=${encodeURIComponent(signedItem.referer || '')}&exp=${signedItem.exp}&sig=${signedItem.sig}`;

      const card = formatStreamCard({
        quality: item.quality,
        isFastLoad: true,
        streamType: 'Direct HLS Stream',
        audio: audioBadge,
        subCount: 5,
        provider: 'VixSrc'
      });

      results.push({
        name: card.name,
        title: card.title,
        url: renditionProxyUrl,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    return results;
  } catch (err) {
    return [];
  }
}

module.exports = {
  name: 'VixSrc',
  getStreams
};
