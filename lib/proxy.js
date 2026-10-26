'use strict';

const axios = require('axios');
const http = require('http');
const https = require('https');
const { isSafeUrl, isValidMediaUrl, createSignedProxyParams, verifyProxySignature, sanitizeHeader } = require('./security');

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 });

const PROXY_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Validates proxy request security (SSRF protection and signature check).
 */
function validateProxyRequest(req) {
  const targetUrl = req.query.url;
  const referer = req.query.referer || '';
  const exp = req.query.exp;
  const sig = req.query.sig;

  if (!targetUrl || typeof targetUrl !== 'string') {
    return { ok: false, status: 400, message: 'Missing url parameter' };
  }

  // 1. SSRF & Protocol Safety Check + Malware/Executable URL check
  if (!isSafeUrl(targetUrl) || !isValidMediaUrl(targetUrl)) {
    return { ok: false, status: 403, message: 'Forbidden target URL (SSRF and media safety policy)' };
  }

  if (referer && !isSafeUrl(referer)) {
    return { ok: false, status: 403, message: 'Forbidden referer URL' };
  }

  // 2. Signature verification (mandatory in production to prevent open proxy relay)
  const isProduction = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  if (isProduction || sig || exp) {
    if (!sig || !exp || !verifyProxySignature(targetUrl, referer, exp, sig)) {
      return { ok: false, status: 403, message: 'Invalid, missing, or expired proxy signature' };
    }
  }

  return { ok: true, targetUrl, referer };
}

/**
 * Handles HLS playlist proxying and relative URL rewriting with security signing.
 */
async function handlePlaylist(req, res, serverUrl) {
  const validation = validateProxyRequest(req);
  if (!validation.ok) {
    return res.status(validation.status).send(validation.message);
  }

  const { targetUrl, referer } = validation;

  try {
    const cleanReferer = sanitizeHeader(referer);
    const headers = {
      'User-Agent': PROXY_UA,
      'Accept': '*/*'
    };

    if (cleanReferer) {
      headers['Referer'] = cleanReferer;
      try {
        headers['Origin'] = new URL(cleanReferer).origin;
      } catch (e) {}
    }

    const upstream = await axios.get(targetUrl, {
      headers,
      timeout: 10000,
      responseType: 'text',
      httpAgent,
      httpsAgent,
      validateStatus: s => s < 400
    });

    res.set('Content-Type', 'application/vnd.apple.mpegurl');
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.set('Access-Control-Allow-Headers', '*');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');

    const baseTargetUrl = new URL(targetUrl);
    const lines = upstream.data.split('\n');

    const rewritten = lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      // 1. Rewrite AES-128 decryption key URIs
      if (trimmed.startsWith('#EXT-X-KEY:')) {
        return line.replace(/URI=["']([^"']+)["']/i, (match, keyUri) => {
          let absKeyUrl = keyUri;
          if (!keyUri.startsWith('http')) {
            absKeyUrl = new URL(keyUri, baseTargetUrl).href;
          }
          const signed = createSignedProxyParams(absKeyUrl, cleanReferer || targetUrl);
          const proxiedKeyUrl = `${serverUrl}/hls/key?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
          return `URI="${proxiedKeyUrl}"`;
        });
      }

      // 2. Rewrite Audio & Subtitle rendition URIs in master playlist
      if (trimmed.startsWith('#EXT-X-MEDIA:')) {
        return line.replace(/URI=["']([^"']+)["']/i, (match, mediaUri) => {
          let absMediaUrl = mediaUri;
          if (!mediaUri.startsWith('http')) {
            absMediaUrl = new URL(mediaUri, baseTargetUrl).href;
          }
          const signed = createSignedProxyParams(absMediaUrl, cleanReferer || targetUrl);
          const proxiedMediaUrl = `${serverUrl}/hls/manifest.m3u8?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
          return `URI="${proxiedMediaUrl}"`;
        });
      }

      // Rewrite EXT-X-MAP initialization segment URIs
      if (trimmed.startsWith('#EXT-X-MAP:')) {
        return line.replace(/URI=["']([^"']+)["']/i, (match, mapUri) => {
          let absMapUrl = mapUri;
          if (!mapUri.startsWith('http')) {
            absMapUrl = new URL(mapUri, baseTargetUrl).href;
          }
          if (cleanReferer) {
            const signed = createSignedProxyParams(absMapUrl, cleanReferer);
            return `URI="${serverUrl}/hls/segment.ts?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}"`;
          }
          return `URI="${absMapUrl}"`;
        });
      }

      // 3. Skip comments / metadata tags
      if (trimmed.startsWith('#')) {
        return line;
      }

      // 4. Playlist or segment URI line
      let absUrl = trimmed;
      if (!trimmed.startsWith('http')) {
        absUrl = new URL(trimmed, baseTargetUrl).href;
      }

      const isSegment = /\.(ts|m4s|mp4|aac|mp3|jpg|png|jpeg)$/i.test(absUrl) || /playlist_\d+/i.test(absUrl) || /seg-\d+/i.test(absUrl);
      const isPlaylist = !isSegment && (absUrl.includes('.m3u8') || /\/playlist(\.|$|\?)/i.test(absUrl) || absUrl.includes('manifest'));

      // If it's a nested playlist, route through manifest proxy with signature
      if (isPlaylist) {
        const signed = createSignedProxyParams(absUrl, cleanReferer || targetUrl);
        return `${serverUrl}/hls/manifest.m3u8?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
      }

      // For video/audio segments: proxy through segment route if referer protection is needed
      if (cleanReferer) {
        const signed = createSignedProxyParams(absUrl, cleanReferer);
        return `${serverUrl}/hls/segment.ts?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
      }

      return absUrl;
    }).join('\n');

    return res.status(200).send(rewritten);
  } catch (err) {
    return res.status(502).send('Error fetching upstream playlist');
  }
}

/**
 * Handles AES-128 decryption key requests with signature validation.
 */
async function handleKey(req, res) {
  const validation = validateProxyRequest(req);
  if (!validation.ok) {
    return res.status(validation.status).send(validation.message);
  }

  const { targetUrl, referer } = validation;

  try {
    const cleanReferer = sanitizeHeader(referer);
    const headers = {
      'User-Agent': PROXY_UA,
      'Accept': '*/*'
    };
    if (cleanReferer) {
      headers['Referer'] = cleanReferer;
      try {
        headers['Origin'] = new URL(cleanReferer).origin;
      } catch (e) {}
    }

    const upstream = await axios.get(targetUrl, {
      headers,
      timeout: 8000,
      responseType: 'arraybuffer',
      httpAgent,
      httpsAgent,
      validateStatus: s => s < 400
    });

    res.set('Content-Type', 'application/octet-stream');
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.set('Cache-Control', 'public, max-age=86400');

    return res.status(200).send(upstream.data);
  } catch (err) {
    return res.status(502).send('Error fetching key');
  }
}

/**
 * Handles video segment streaming with Range request support and SSRF validation.
 */
async function handleSegment(req, res) {
  const validation = validateProxyRequest(req);
  if (!validation.ok) {
    return res.status(validation.status).send(validation.message);
  }

  const { targetUrl, referer } = validation;

  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Range, Content-Type');
    return res.status(200).end();
  }

  try {
    const cleanReferer = sanitizeHeader(referer);
    let origin;
    if (cleanReferer) {
      try {
        origin = new URL(cleanReferer).origin;
      } catch (e) {}
    }

    const headers = {
      'User-Agent': PROXY_UA,
      ...(cleanReferer ? { 'Referer': cleanReferer } : {}),
      ...(origin ? { 'Origin': origin } : {}),
      ...(req.headers.range ? { 'Range': req.headers.range } : {})
    };

    const upstream = await axios.get(targetUrl, {
      headers,
      timeout: 25000,
      responseType: 'stream',
      httpAgent,
      httpsAgent,
      validateStatus: s => s < 400
    });

    res.status(upstream.status);
    ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control'].forEach(h => {
      if (upstream.headers[h]) res.set(h, upstream.headers[h]);
    });

    res.set('Access-Control-Allow-Origin', '*');
    upstream.data.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).send('Error proxying video segment');
    }
  }
}

module.exports = {
  handlePlaylist,
  handleKey,
  handleSegment
};
