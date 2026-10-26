'use strict';

const crypto = require('crypto');

// Strong secret for HMAC token signing
const PROXY_SECRET = process.env.PROXY_SECRET || (() => {
  // Use VERCEL_URL + fallback salt if present, otherwise generate a secure key
  if (process.env.VERCEL_URL) {
    return crypto.createHash('sha256').update(`${process.env.VERCEL_URL}-ggplay-secure-proxy-salt-99`).digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
})();

// Comprehensive forbidden IP patterns and private network CIDRs for SSRF prevention
const FORBIDDEN_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^169\.254\./,        // Link-local / Cloud metadata (AWS, GCP, Azure)
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./, // Carrier-Grade NAT (RFC 6598)
  /^0\./,
  /^100\.100\.100\.200/, // Alibaba cloud metadata
  /^\[?::1\]?$/,
  /^\[?0*::0*\]?$/,      // [::] IPv6 unspecified
  /^\[?::ffff:(127\.|169\.254\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1]))/i, // IPv4-mapped IPv6
  /^\[?[fF][cCdD]/,      // IPv6 unique local (fc00::/7)
  /^\[?[fF][eE][89aAbB]/,// IPv6 link-local (fe80::/10)
  /metadata\.google\.internal/i,
  /metadata\.aws/i
];

// Forbidden dangerous / executable extensions to prevent malware or exploit payloads
const DANGEROUS_EXTENSIONS = /\.(exe|bat|cmd|msi|apk|vbs|scr|pif|jar|ps1|sh|com|dll|bin|iso|dmg|svg)(\?|$)/i;

/**
 * Validates that a URL is a legitimate public web URL and not an internal SSRF target.
 */
function isSafeUrl(urlString) {
  if (!urlString || typeof urlString !== 'string') return false;

  try {
    const parsed = new URL(urlString);

    // Only allow http and https
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    const hostname = parsed.hostname;

    // Check against forbidden host patterns
    for (const pattern of FORBIDDEN_HOST_PATTERNS) {
      if (pattern.test(hostname)) {
        return false;
      }
    }

    return true;
  } catch (err) {
    return false;
  }
}

/**
 * Validates that a stream URL points to media and NOT executable malware/payloads.
 */
function isValidMediaUrl(urlString) {
  if (!urlString || typeof urlString !== 'string') return false;

  try {
    const parsed = new URL(urlString, 'http://localhost');

    // 1. Strictly block executable/malware extensions everywhere
    if (DANGEROUS_EXTENSIONS.test(parsed.pathname) || DANGEROUS_EXTENSIONS.test(parsed.search)) {
      return false;
    }

    // 2. Relative routes or addon proxy endpoints (/hls/* or /subtitles.vtt) are valid
    if (urlString.startsWith('/hls/') || urlString.startsWith('/subtitles.vtt')) {
      return true;
    }

    if (parsed.pathname.startsWith('/hls/') || parsed.pathname.startsWith('/subtitles.vtt')) {
      return true;
    }

    // 3. External media URL must be a safe public URL
    return isSafeUrl(urlString);
  } catch {
    return false;
  }
}

/**
 * Signs a URL with an HMAC-SHA256 token and expiration timestamp.
 * Token is valid for 6 hours by default.
 */
function createSignedProxyParams(targetUrl, referer = '', ttlSeconds = 6 * 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${encodeURIComponent(targetUrl)}|${encodeURIComponent(referer || '')}|${exp}`;
  const sig = crypto.createHmac('sha256', PROXY_SECRET).update(payload).digest('hex').substring(0, 32);

  return {
    url: targetUrl,
    referer: referer || undefined,
    exp,
    sig
  };
}

/**
 * Verifies that a signed proxy request is valid and has not expired or been tampered with.
 */
function verifyProxySignature(targetUrl, referer, exp, sig) {
  if (!targetUrl || !exp || !sig || typeof sig !== 'string' || sig.length !== 32) {
    return false;
  }

  const expNum = Number(exp);
  const now = Math.floor(Date.now() / 1000);

  // Strict integer and timestamp boundaries (cannot be expired or more than 24h into the future)
  if (!Number.isInteger(expNum) || expNum < now || expNum > now + (24 * 3600)) {
    return false;
  }

  const payload = `${encodeURIComponent(targetUrl)}|${encodeURIComponent(referer || '')}|${expNum}`;
  const expectedSig = crypto.createHmac('sha256', PROXY_SECRET).update(payload).digest('hex').substring(0, 32);

  // Constant-time comparison to prevent timing attacks
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  } catch {
    return false;
  }
}

/**
 * Validates and sanitizes IMDb ID, type, season, and episode.
 */
function sanitizeStremioInput(id, type) {
  if (!id || typeof id !== 'string') {
    throw new Error('Missing ID parameter');
  }

  const parts = id.trim().split(':');
  const imdbId = parts[0];

  // Strict IMDb ID format: tt followed by 7 to 10 digits
  if (!/^tt\d{7,10}$/.test(imdbId)) {
    throw new Error(`Invalid IMDb ID format: ${imdbId}`);
  }

  const cleanType = (type === 'series') ? 'series' : 'movie';

  if (parts.length >= 3) {
    const season = parseInt(parts[1], 10);
    const episode = parseInt(parts[2], 10);

    if (isNaN(season) || season < 1 || season > 999 || isNaN(episode) || episode < 1 || episode > 999) {
      throw new Error(`Invalid season or episode format in ${id}`);
    }

    return {
      imdbId,
      season,
      episode,
      type: 'series'
    };
  }

  return {
    imdbId,
    season: null,
    episode: null,
    type: cleanType
  };
}

/**
 * Strips carriage returns, newlines, and control characters to prevent CRLF injection.
 */
function sanitizeHeader(val) {
  if (!val || typeof val !== 'string') return '';
  return val.replace(/[\x00-\x1F\x7F]/g, '').trim();
}

module.exports = {
  isSafeUrl,
  isValidMediaUrl,
  createSignedProxyParams,
  verifyProxySignature,
  sanitizeStremioInput,
  sanitizeHeader
};
