'use strict';

const axios = require('axios');
const { createSignedProxyParams } = require('../security');
const { formatStreamCard } = require('../languages');

const VAPLAYER_API = 'https://streamdata.vaplayer.ru/api.php';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  if (!imdbId) {
    return [];
  }

  const isTv = (type === 'series' || type === 'tv');

  try {
    const url = isTv
      ? `${VAPLAYER_API}?imdb=${imdbId}&type=tv&season=${season || 1}&episode=${episode || 1}`
      : `${VAPLAYER_API}?imdb=${imdbId}&type=movie`;

    const res = await axios.get(url, {
      headers: {
        'User-Agent': UA,
        'Referer': 'https://vaplayer.ru/'
      },
      timeout: 5000,
      validateStatus: s => s < 400
    });

    if (!res.data || !res.data.data || !Array.isArray(res.data.data.stream_urls)) {
      return [];
    }

    const streamUrls = res.data.data.stream_urls;
    const fileName = String(res.data.data.file_name || '').toLowerCase();
    const results = [];

    // Detect audio characteristics from release metadata
    let audioTag = '🔊 Audio: English';
    if ((fileName.includes('japanese') || fileName.includes('jpn')) && (fileName.includes('dual') || fileName.includes('eng'))) {
      audioTag = '🎧 Dual Audio (EN/JP • 5.1)';
    } else if (fileName.includes('japanese') || fileName.includes('jpn')) {
      audioTag = '🔊 Audio: Japanese';
    } else if (fileName.includes('5.1') || fileName.includes('ddp5.1') || fileName.includes('eac3')) {
      audioTag = '🔊 Audio: English (5.1)';
    }

    // Detect quality from release metadata
    let quality = '1080';
    if (fileName.includes('2160') || fileName.includes('4k') || fileName.includes('uhd')) {
      quality = '4k';
    } else if (fileName.includes('720')) {
      quality = '720';
    }

    // Extract multi-language subtitles if available
    const subs = [];
    if (Array.isArray(res.data.default_subs)) {
      for (const sub of res.data.default_subs) {
        if (sub && sub.url) {
          subs.push({
            id: String(sub.code || sub.lang || 'sub'),
            lang: sub.lang || sub.code || 'English',
            label: sub.lang || sub.code || 'English',
            url: sub.url,
            referer: 'https://vaplayer.ru/'
          });
        }
      }
    }

    const baseProxy = `${serverUrl}/hls/manifest.m3u8`;

    streamUrls.forEach((streamUrl, idx) => {
      if (typeof streamUrl === 'string' && streamUrl.startsWith('http')) {
        const streamReferer = streamUrl.includes('highperformancebrands.site') ? '' : 'https://vaplayer.ru/';
        const signed = createSignedProxyParams(streamUrl, streamReferer);
        const proxyUrl = `${baseProxy}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
        const card = formatStreamCard({
          quality,
          isFastLoad: false,
          streamType: 'Multi-Quality HLS Stream',
          audio: audioTag,
          subCount: subs.length,
          provider: 'VAPlayer',
          server: `Server ${idx + 1}`
        });

        results.push({
          name: card.name,
          title: card.title,
          url: proxyUrl,
          subtitles: subs.length > 0 ? subs : undefined,
          behaviorHints: {
            notWebReady: false
          }
        });
      }
    });

    return results;
  } catch (err) {
    return [];
  }
}

module.exports = {
  name: 'VAPlayer',
  getStreams
};
