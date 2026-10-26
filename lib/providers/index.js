'use strict';

const { isValidMediaUrl, isSafeUrl } = require('../security');

const vidlink = require('./vidlink');
const videasy = require('./videasy');
const cinejoy = require('./cinejoy');
const vixsrc = require('./vixsrc');
const vaplayer = require('./vaplayer');
const directweb = require('./directweb');

// Registered HTTP stream providers (fast datacenter-resilient providers run concurrently)
const providers = [
  vidlink,
  videasy,
  cinejoy,
  vixsrc,
  vaplayer,
  directweb
];

const PROVIDER_TIMEOUT_MS = 6000;

/**
 * Runs a provider with an isolated timeout.
 */
async function runProvider(provider, query) {
  try {
    const timerPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout after ${PROVIDER_TIMEOUT_MS}ms`)), PROVIDER_TIMEOUT_MS)
    );

    const result = await Promise.race([
      provider.getStreams(query),
      timerPromise
    ]);

    return Array.isArray(result) ? result : [];
  } catch (err) {
    return [];
  }
}

/**
 * Aggregates HTTP streams across all providers with 4K and quality sorting.
 */
async function aggregateStreams(query) {
  const results = await Promise.all(
    providers.map(provider => runProvider(provider, query))
  );

  const flatStreams = results.flat();
  const seenUrls = new Set();
  const uniqueStreams = [];

  for (const st of flatStreams) {
    if (!st || !st.url || typeof st.url !== 'string') continue;

    // Strict malware & protocol safety check
    if (!isValidMediaUrl(st.url)) {
      continue;
    }

    // Strict safety check: ABSOLUTELY NO TORRENTS
    if (st.infoHash || st.sources) {
      delete st.infoHash;
      delete st.sources;
    }

    // Validate and sanitize subtitles if present
    if (Array.isArray(st.subtitles)) {
      st.subtitles = st.subtitles.filter(sub => sub && typeof sub.url === 'string' && isSafeUrl(sub.url));
      if (st.subtitles.length === 0) {
        delete st.subtitles;
      }
    }

    // Enforce uniform title: "GGplay"
    st.name = 'GGplay';

    if (!seenUrls.has(st.url)) {
      seenUrls.add(st.url);
      uniqueStreams.push(st);
    }
  }

  // Sort streams: 4K/2160p FIRST, then 1080p / Auto, 720p, 480p, others
  uniqueStreams.sort((a, b) => {
    const getScore = (item) => {
      const text = `${item.name || ''} ${item.title || ''}`.toLowerCase();
      if (text.includes('4k') || text.includes('2160') || text.includes('uhd')) return 130;
      if (text.includes('1080p') || text.includes('full hd')) return 100;
      if (text.includes('auto')) return 90;
      if (text.includes('720p')) return 80;
      if (text.includes('480p')) return 60;
      if (text.includes('360p')) return 40;
      return 50;
    };
    return getScore(b) - getScore(a);
  });

  return uniqueStreams;
}

module.exports = {
  aggregateStreams,
  providers
};
