'use strict';

const axios = require('axios');
const http = require('http');
const https = require('https');
const stream = require('stream');
const { isSafeUrl, isValidMediaUrl, createSignedProxyParams, verifyProxySignature, sanitizeHeader } = require('./security');

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 });

const PROXY_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOVIEBOX_UA = 'com.community.mbox.in/50020130 (Linux; U; Android 14; en_US; Pixel 8; Build/UD1A.230803.041; Cronet/145.0.7582.0)';

/**
 * Validates proxy request security (SSRF protection and cryptographic signature check).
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

  // 2. Cryptographic signature verification (mandatory to prevent open proxy relay)
  if (!sig || !exp || !verifyProxySignature(targetUrl, referer, exp, sig)) {
    return { ok: false, status: 403, message: 'Invalid, missing, or expired proxy signature' };
  }

  return { ok: true, targetUrl, referer };
}

/**
 * Filters a master playlist to retain only the variant matching targetResolution,
 * while preserving all EXT-X-MEDIA (audio, subtitle) and stream header tags.
 */
function filterMasterPlaylist(rawText, filter) {
  if (!filter || typeof filter !== 'string') return rawText;

  const lines = rawText.split('\n');
  const variants = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('#EXT-X-STREAM-INF:')) {
      for (let j = i + 1; j < lines.length; j++) {
        const nextTrimmed = lines[j].trim();
        if (nextTrimmed && !nextTrimmed.startsWith('#')) {
          variants.push({
            infIndex: i,
            uriIndex: j,
            infLine: trimmed,
            uriLine: nextTrimmed
          });
          i = j;
          break;
        }
      }
    }
  }

  if (variants.length === 0) return rawText;

  function matches(v) {
    const resMatch = v.infLine.match(/RESOLUTION=(\d+x\d+)/i);
    const res = resMatch ? resMatch[1] : '';
    const height = res ? res.split('x')[1] + 'p' : '';
    const nameMatch = v.infLine.match(/NAME=["']?([^"',\s]+)["']?/i);
    const name = nameMatch ? nameMatch[1] : '';

    const f = filter.toLowerCase();
    if (res && res.toLowerCase() === f) return true;
    if (height && height.toLowerCase() === f) return true;
    if (height && height.replace('p', '') === f.replace('p', '')) return true;
    if (name && name.toLowerCase() === f) return true;
    if (v.uriLine.toLowerCase().includes(f)) return true;
    return false;
  }

  const matchingVariants = variants.filter(matches);
  if (matchingVariants.length === 0) {
    return rawText;
  }

  const discardIndices = new Set();
  for (const v of variants) {
    if (!matches(v)) {
      discardIndices.add(v.infIndex);
      discardIndices.add(v.uriIndex);
    }
  }

  const resultLines = [];
  for (let i = 0; i < lines.length; i++) {
    if (!discardIndices.has(i)) {
      resultLines.push(lines[i]);
    }
  }

  return resultLines.join('\n');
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

  if (req.method === 'OPTIONS') {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Max-Age': '86400'
    });
    return res.status(200).end();
  }

  try {
    const cleanReferer = sanitizeHeader(referer);
    let userAgent = PROXY_UA;
    if (targetUrl.includes('bcdn.hakunaymatata.com') || targetUrl.includes('cacdn.hakunaymatata.com') || targetUrl.includes('aoneroom.com')) {
      userAgent = MOVIEBOX_UA;
    }

    const headers = {
      'User-Agent': userAgent,
      'Accept': '*/*'
    };

    if (cleanReferer) {
      headers['Referer'] = cleanReferer;
      try {
        headers['Origin'] = new URL(cleanReferer).origin;
      } catch (e) {}
    }

    const cleanTargetUrl = targetUrl.split('#')[0];
    const baseTargetUrl = new URL(targetUrl);
    const filterRes = baseTargetUrl.hash ? decodeURIComponent(baseTargetUrl.hash.replace(/^#res=/, '')) : null;

    const upstream = await axios.get(cleanTargetUrl, {
      headers,
      timeout: 10000,
      responseType: 'text',
      maxContentLength: 10 * 1024 * 1024, // Prevent memory exhaustion: max 10MB playlist
      maxBodyLength: 10 * 1024 * 1024,
      maxRedirects: 0, // Prevent SSRF via 302 redirects
      httpAgent,
      httpsAgent,
      validateStatus: s => s < 400
    });

    res.set('Content-Type', 'application/vnd.apple.mpegurl');
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.set('Access-Control-Allow-Headers', '*');
    res.set('Access-Control-Expose-Headers', 'Content-Length, Content-Type');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');

    const manifestText = filterRes ? filterMasterPlaylist(upstream.data, filterRes) : upstream.data;
    const lines = manifestText.split('\n');
    let nextIsVariantPlaylist = false;

    const rewritten = lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      // Check if this line is an EXT-X-STREAM-INF tag (the next URI line is ALWAYS a variant playlist)
      if (trimmed.startsWith('#EXT-X-STREAM-INF:')) {
        nextIsVariantPlaylist = true;
        return line;
      }

      // 1. Rewrite AES-128 decryption key URIs
      if (trimmed.startsWith('#EXT-X-KEY:')) {
        return line.replace(/URI=["']([^"']+)["']/i, (match, keyUri) => {
          let absKeyUrl = keyUri;
          if (!keyUri.startsWith('http')) {
            absKeyUrl = new URL(keyUri, baseTargetUrl).href;
          }
          if (!isSafeUrl(absKeyUrl)) return match;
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
          if (!isSafeUrl(absMediaUrl)) return match;

          // If subtitle track, proxy to /subtitles.vtt
          const isSubtitleMedia = /TYPE=SUBTITLES/i.test(line);
          const signed = createSignedProxyParams(absMediaUrl, cleanReferer || targetUrl);
          const route = isSubtitleMedia ? '/subtitles.vtt' : '/hls/manifest.m3u8';
          const proxiedMediaUrl = `${serverUrl}${route}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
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
          if (!isSafeUrl(absMapUrl)) return match;
          const isMapDisguised = absMapUrl.includes('highperformancebrands.site') || absMapUrl.includes('onlinecoursecreator.site') || /\.(html|png|jpg|jpeg)(\?|$)/i.test(absMapUrl);
          if (isMapDisguised) {
            const signed = createSignedProxyParams(absMapUrl, '');
            return `URI="${serverUrl}/hls/segment.ts?url=${encodeURIComponent(signed.url)}&referer=&exp=${signed.exp}&sig=${signed.sig}"`;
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

      if (!isSafeUrl(absUrl)) return line;

      // Check if this URI line is a variant playlist following #EXT-X-STREAM-INF
      const isVariant = nextIsVariantPlaylist;
      nextIsVariantPlaylist = false;

      const isSegment = !isVariant && (/\.(ts|m4s|mp4|aac|mp3|jpg|png|jpeg|html)(\?|$)/i.test(absUrl) || /playlist_\d+/i.test(absUrl) || /seg-\d+/i.test(absUrl) || /page-\d+/i.test(absUrl));
      const isPlaylist = isVariant || (!isSegment && (absUrl.includes('.m3u8') || /\/playlist(\.|$|\?)/i.test(absUrl) || absUrl.includes('manifest')));

      // If it's a nested playlist, route through manifest proxy with signature
      if (isPlaylist) {
        const signed = createSignedProxyParams(absUrl, cleanReferer || targetUrl);
        return `${serverUrl}/hls/manifest.m3u8?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
      }

      // For video/audio segments: standard .ts / .m4s / .mp4 segments stream directly from CDN to player!
      // This saves 99.9% of Vercel bandwidth by not routing gigabytes of video through serverless functions.
      // Proxy ONLY disguised segments (such as .html or anti-piracy hosts that block direct players).
      const isDisguisedOrBlocked = absUrl.includes('highperformancebrands.site') ||
        absUrl.includes('onlinecoursecreator.site') ||
        absUrl.includes('blackpuma78.boats') ||
        absUrl.includes('finalsignal.top') ||
        /\.(html|png|jpg|jpeg)(\?|$)/i.test(absUrl);

      if (isDisguisedOrBlocked) {
        // Disguised segments on .site domains fail if external referer is sent; strip referer for .site
        const segmentReferer = (absUrl.includes('.site') || absUrl.includes('highperformancebrands.site') || absUrl.includes('onlinecoursecreator.site')) ? '' : (cleanReferer || '');
        const signed = createSignedProxyParams(absUrl, segmentReferer);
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

  if (req.method === 'OPTIONS') {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Max-Age': '86400'
    });
    return res.status(200).end();
  }

  try {
    const cleanReferer = sanitizeHeader(referer);
    let userAgent = PROXY_UA;
    if (targetUrl.includes('bcdn.hakunaymatata.com') || targetUrl.includes('cacdn.hakunaymatata.com') || targetUrl.includes('aoneroom.com')) {
      userAgent = MOVIEBOX_UA;
    }

    const headers = {
      'User-Agent': userAgent,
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
      maxRedirects: 0,
      httpAgent,
      httpsAgent,
      validateStatus: s => s < 400
    });

    res.set({
      'Content-Type': 'application/octet-stream',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Type',
      'Cache-Control': 'private, no-transform, max-age=3600'
    });

    return res.status(200).send(upstream.data);
  } catch (err) {
    return res.status(502).send('Error fetching key');
  }
}

/**
 * Handles video segment streaming with Range request support, client abort detection,
 * and socket leak prevention.
 */
async function handleSegment(req, res) {
  const validation = validateProxyRequest(req);
  if (!validation.ok) {
    return res.status(validation.status).send(validation.message);
  }

  const { targetUrl, referer } = validation;

  if (req.method === 'OPTIONS') {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type',
      'Access-Control-Max-Age': '86400'
    });
    return res.status(200).end();
  }

  const abortController = new AbortController();

  // Cancel upstream fetch immediately if client disconnects or scrubs to prevent socket exhaustion
  req.on('close', () => abortController.abort());
  res.on('close', () => abortController.abort());

  try {
    let cleanReferer = sanitizeHeader(referer);
    // CDNs like highperformancebrands.site, onlinecoursecreator.site or any .site anti-piracy domains block external referers
    if (targetUrl.includes('.site') || targetUrl.includes('highperformancebrands.site') || targetUrl.includes('onlinecoursecreator.site') || /\.(html|png|jpg|jpeg)(\?|$)/i.test(targetUrl)) {
      cleanReferer = '';
    }

    let origin;
    if (cleanReferer) {
      try {
        origin = new URL(cleanReferer).origin;
      } catch (e) {}
    }

    let userAgent = PROXY_UA;
    if (targetUrl.includes('bcdn.hakunaymatata.com') || targetUrl.includes('cacdn.hakunaymatata.com') || targetUrl.includes('aoneroom.com')) {
      userAgent = MOVIEBOX_UA;
    }

    const headers = {
      'User-Agent': userAgent,
      ...(cleanReferer ? { 'Referer': cleanReferer } : {}),
      ...(origin ? { 'Origin': origin } : {}),
      ...(req.headers.range ? { 'Range': req.headers.range } : {})
    };

    const upstream = await axios.get(targetUrl, {
      headers,
      timeout: 9000,
      responseType: 'stream',
      signal: abortController.signal,
      maxRedirects: 0, // Prevent SSRF redirect bypass
      httpAgent,
      httpsAgent,
      validateStatus: s => s < 400
    });

    res.status(upstream.status);
    ['content-length', 'content-range', 'accept-ranges', 'cache-control'].forEach(h => {
      if (upstream.headers[h]) res.set(h, upstream.headers[h]);
    });

    // Ensure player engines (ExoPlayer, VLC, browser) receive a valid media MIME type instead of disguised text/html
    const upstreamType = (upstream.headers['content-type'] || '').toLowerCase();
    if (!upstreamType || upstreamType.includes('text/html') || upstreamType.includes('text/plain') || upstreamType.includes('application/octet-stream')) {
      if (/\.(m4s|mp4)(\?|$)/i.test(targetUrl)) {
        res.set('Content-Type', 'video/mp4');
      } else {
        res.set('Content-Type', 'video/mp2t');
      }
    } else {
      res.set('Content-Type', upstream.headers['content-type']);
    }

    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type'
    });

    // Safe streaming pipeline with unhandled error prevention
    stream.pipeline(upstream.data, res, (err) => {
      if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE' && !abortController.signal.aborted) {
        // Handled cleanly without process crash
      }
    });
  } catch (err) {
    if (!res.headersSent && !abortController.signal.aborted) {
      res.status(502).send('Error proxying video segment');
    }
  }
}

/**
 * Handles subtitle proxying (/subtitles.vtt) with CORS headers, upstream Referer spoofing,
 * and automatic SRT-to-WebVTT conversion.
 */
async function handleSubtitle(req, res) {
  const validation = validateProxyRequest(req);
  if (!validation.ok) {
    return res.status(validation.status).send(validation.message);
  }

  const { targetUrl, referer } = validation;

  if (req.method === 'OPTIONS') {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Max-Age': '86400'
    });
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
      'Accept': 'text/vtt, text/plain, */*',
      ...(cleanReferer ? { 'Referer': cleanReferer } : {}),
      ...(origin ? { 'Origin': origin } : {})
    };

    const upstream = await axios.get(targetUrl, {
      headers,
      timeout: 12000,
      responseType: 'text',
      maxContentLength: 10 * 1024 * 1024, // Prevent memory exhaustion: max 10MB subtitle
      maxBodyLength: 10 * 1024 * 1024,
      maxRedirects: 0,
      httpAgent,
      httpsAgent,
      validateStatus: s => s < 400
    });

    let body = upstream.data || '';
    if (typeof body !== 'string') {
      body = String(body);
    }

    // Auto-convert SRT to WebVTT if incoming format is SubRip or missing WEBVTT header
    if (!body.trim().startsWith('WEBVTT')) {
      body = 'WEBVTT\n\n' + body
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    }

    res.set({
      'Content-Type': 'text/vtt; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Type',
      'Cache-Control': 'public, max-age=86400'
    });

    return res.status(200).send(body);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).send('Error proxying subtitle');
    }
  }
}

module.exports = {
  handlePlaylist,
  handleKey,
  handleSegment,
  handleSubtitle
};
