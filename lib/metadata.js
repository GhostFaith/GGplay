'use strict';

const axios = require('axios');
const http = require('http');
const https = require('https');
const cache = require('./cache');
const { sanitizeStremioInput } = require('./security');

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });

const CINEMETA_URL = 'https://v3-cinemeta.strem.io/meta';

/**
 * Parses Stremio ID and content type with strict security sanitization.
 */
function parseStremioId(id, type) {
  return sanitizeStremioInput(id, type);
}

/**
 * Resolves title, year, and TMDB ID from IMDb ID with high resilience
 * and negative-caching prevention.
 */
async function resolveMetadata(imdbId, type = 'movie') {
  const cacheKey = `meta:${imdbId}:${type}`;

  // 1. Check existing valid cache
  const cached = cache.get(cacheKey);
  if (cached && cached.tmdbId) {
    return cached;
  }

  const tmdbKey = process.env.TMDB_API_KEY || '15d2ea6d0dc1d476efbca3eba2b9bbfb';
  const cinemetaType = type === 'series' ? 'series' : 'movie';

  // 2. Fetch TMDB authoritative find and Cinemeta concurrently in parallel
  const [tmdbSettled, cinemetaSettled] = await Promise.allSettled([
    axios.get(`https://api.themoviedb.org/3/find/${imdbId}?external_source=imdb_id&api_key=${tmdbKey}`, {
      timeout: 4500,
      httpAgent,
      httpsAgent
    }),
    axios.get(`${CINEMETA_URL}/${cinemetaType}/${imdbId}.json`, {
      timeout: 4500,
      headers: { 'User-Agent': 'GGplay-Stremio/2.0' },
      httpAgent,
      httpsAgent
    })
  ]);

  let tmdbMatch = null;
  if (tmdbSettled.status === 'fulfilled' && tmdbSettled.value.data) {
    const data = tmdbSettled.value.data;
    tmdbMatch = data?.tv_results?.[0] || data?.movie_results?.[0];
  }

  let cinemetaMeta = null;
  if (cinemetaSettled.status === 'fulfilled' && cinemetaSettled.value.data?.meta) {
    cinemetaMeta = cinemetaSettled.value.data.meta;
  }

  // 3. Authoritative TMDB match: always current, prevents stale/deleted IDs
  if (tmdbMatch && tmdbMatch.id) {
    const yearStr = tmdbMatch.release_date || tmdbMatch.first_air_date || '';
    const year = parseInt(yearStr.split('-')[0], 10) ||
      (cinemetaMeta?.year ? parseInt(String(cinemetaMeta.year).substring(0, 4), 10) : null);

    const result = {
      imdbId,
      tmdbId: tmdbMatch.id,
      title: tmdbMatch.title || tmdbMatch.name || cinemetaMeta?.name || '',
      year,
      type
    };
    cache.set(cacheKey, result, 60 * 60 * 1000);
    return result;
  }

  // 4. Fallback to Cinemeta if TMDB lookup missed or timed out
  if (cinemetaMeta) {
    const year = cinemetaMeta.year
      ? parseInt(String(cinemetaMeta.year).substring(0, 4), 10)
      : (cinemetaMeta.releaseInfo ? parseInt(String(cinemetaMeta.releaseInfo).substring(0, 4), 10) : null);

    const result = {
      imdbId,
      tmdbId: cinemetaMeta.moviedb_id || null,
      title: cinemetaMeta.name || '',
      year,
      type
    };

    if (result.tmdbId) {
      cache.set(cacheKey, result, 60 * 60 * 1000);
      return result;
    }
  }

  // 5. Fallback if metadata completely failed or has no tmdbId
  const fallback = {
    imdbId,
    tmdbId: null,
    title: cinemetaMeta?.name || imdbId,
    year: null,
    type
  };

  // Important: Cache failures for at most 15 seconds to prevent cache pollution and lockouts
  cache.set(cacheKey, fallback, 15 * 1000);
  return fallback;
}

module.exports = {
  parseStremioId,
  resolveMetadata
};
