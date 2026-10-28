'use strict';

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const manifest = require('./manifest');
const { parseStremioId, resolveMetadata } = require('./lib/metadata');
const { aggregateStreams } = require('./lib/providers');
const { handlePlaylist, handleKey, handleSegment, handleSubtitle } = require('./lib/proxy');
const { createRateLimiter } = require('./lib/security');
const cache = require('./lib/cache');

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 7000;

// Trust reverse proxies (Render, Vercel, Cloudflare) for accurate client IP rate-limiting & HTTPS detection
app.set('trust proxy', 1);

// Resolve server base URL safely (supports local, Render, Vercel, and reverse proxies)
function getServerBase(req) {
  if (process.env.SERVER_URL) {
    return process.env.SERVER_URL.replace(/\/$/, '');
  }
  if (process.env.RENDER_EXTERNAL_URL) {
    return process.env.RENDER_EXTERNAL_URL.replace(/\/$/, '');
  }
  // On Vercel, use production URL if present, or deployment URL
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  // Trust req.get('host') parsed by Node.js; never trust unverified raw x-forwarded-host
  const reqHost = req ? req.get('host') : null;
  const rawHost = reqHost || vercelHost || `127.0.0.1:${PORT}`;
  const host = String(rawHost).replace(/[^a-zA-Z0-9\.\-:]/g, '');
  const isHttps = req ? (req.secure || req.headers['x-forwarded-proto'] === 'https') : Boolean(vercelHost || process.env.RENDER_EXTERNAL_URL);
  const protocol = isHttps ? 'https' : 'http';
  return `${protocol}://${host}`;
}

// Global middlewares
app.use(cors({ origin: '*' }));
app.use(express.json());

// In-memory sliding-window rate limiters (protects server from bot floods and scraper DoS)
const streamRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 40,
  message: 'Too many stream requests. Please slow down.'
});
const proxyRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 180,
  message: 'Too many proxy requests. Please slow down.'
});

app.use('/stream/', streamRateLimiter);
app.use('/hls/', proxyRateLimiter);
app.use('/subtitles.vtt', proxyRateLimiter);

// Security & Privacy Headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

// Privacy: Prevent web crawler indexing of dynamic routes
app.get('/robots.txt', (req, res) => {
  res.type('text/plain');
  res.send('User-agent: *\nDisallow: /stream/\nDisallow: /hls/\n');
});

// 1. Addon Manifest Route
app.get('/manifest.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const serverUrl = getServerBase(req);
  res.json({
    ...manifest,
    logo: `${serverUrl}/logo.png`
  });
});

// 2. Addon Stream Route: /stream/:type/:id.json
app.get('/stream/:type/:id.json', async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'max-age=60, public');

  const { type, id } = req.params;
  const serverUrl = getServerBase(req);
  const bypassCache = req.query.nocache === '1' || req.headers['cache-control']?.includes('no-cache');

  try {
    const parsed = parseStremioId(id, type);
    const cacheKey = `stream:${parsed.imdbId}:${parsed.type}:${parsed.season || ''}:${parsed.episode || ''}`;

    const fetchStreams = async () => {
      // Step 1: Resolve metadata (Title, TMDB ID, Year)
      const meta = await resolveMetadata(parsed.imdbId, parsed.type);

      // Step 2: Fetch HTTP streams from all active providers
      const foundStreams = await aggregateStreams({
        type: parsed.type,
        imdbId: parsed.imdbId,
        tmdbId: meta.tmdbId,
        title: meta.title,
        year: meta.year,
        season: parsed.season,
        episode: parsed.episode,
        serverUrl
      });

      return foundStreams;
    };

    let streams;
    if (bypassCache) {
      streams = await fetchStreams();
      cache.set(cacheKey, streams, 60000);
    } else {
      streams = await cache.getOrFetch(cacheKey, fetchStreams, parseInt(process.env.CACHE_TTL_MS, 10) || 120000);
    }

    return res.json({ streams: streams || [] });
  } catch (err) {
    return res.json({ streams: [] });
  }
});

// 3. Built-in HLS Proxy Routes (Protected with SSRF validation and HMAC signature)
app.get('/hls/manifest.m3u8', async (req, res) => {
  const serverUrl = getServerBase(req);
  return handlePlaylist(req, res, serverUrl);
});

app.get('/hls/key', async (req, res) => {
  return handleKey(req, res);
});

app.get('/hls/segment.ts', async (req, res) => {
  return handleSegment(req, res);
});

// 4. Subtitle Proxy Route (Protected with SSRF validation, Referer spoofing, WebVTT headers & CORS)
app.get('/subtitles.vtt', async (req, res) => {
  return handleSubtitle(req, res);
});
app.options('/subtitles.vtt', async (req, res) => {
  return handleSubtitle(req, res);
});

// 5. Status Route
app.get('/status', (req, res) => {
  res.json({
    status: 'online',
    version: manifest.version,
    activeProviders: [
      'Videasy (4K/1080p)',
      'Cinejoy (4K HEVC/5.1 DD+)',
      'Vidlink (1080p/720p)',
      'VixSrc',
      'VAPlayer',
      'DirectWeb'
    ],
    protocol: 'pure-http'
  });
});

// Start listening if run as main application
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`=======================================================`);
    console.log(`  GGplay Stremio Addon v${manifest.version}`);
    console.log(`=======================================================`);
    console.log(`  Web Dashboard:  http://127.0.0.1:${PORT}`);
    console.log(`  Manifest URL:   http://127.0.0.1:${PORT}/manifest.json`);
    console.log(`  Stremio Link:   stremio://127.0.0.1:${PORT}/manifest.json`);
    console.log(`=======================================================`);
  });
}

module.exports = app;
