'use strict';

const crypto = require('crypto');

// Secret for HMAC token signing (falls back to a hash of machine/app info if not in env)
const PROXY_SECRET = process.env.PROXY_SECRET || crypto.createHash('sha256').update(process.env.VERCEL_URL || 'ggplay-streams-secret-key-default').digest('hex');

// Forbidden IP patterns and private network CIDRs for SSRF prevention
const FORBIDDEN_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^169\.254\./, // AWS/GCP/Azure link-local / instance metadata
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?[fF][cCdD]/, // Unique local address
  /^\[?[fF][eE][89aAbB]/, // Link-local address
  /metadata\.google\.internal/i,
  /metadata\.aws/i
];

// Forbidden dangerous / executable extensions to prevent malware or exploit payloads
const DANGEROUS_EXTENSIONS = /\.(exe|bat|cmd|msi|apk|vbs|scr|pif|jar|ps1|sh|com|dll|bin|iso|dmg)(\?|$)/i;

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
    const parsed = new URL(urlString);
    if (DANGEROUS_EXTENSIONS.test(parsed.pathname)) {
      return false;
    }

    // If it's an internal addon HLS proxy route, it's valid (parameters are verified on arrival)
    if (parsed.pathname.startsWith('/hls/')) {
      return true;
    }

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
  const payload = `${targetUrl}|${referer}|${exp}`;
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
  if (!targetUrl || !exp || !sig) {
    return false;
  }

  // Check expiration
  const now = Math.floor(Date.now() / 1000);
  if (parseInt(exp, 10) < now) {
    return false;
  }

  const payload = `${targetUrl}|${referer || ''}|${exp}`;
  const expectedSig = crypto.createHmac('sha256', PROXY_SECRET).update(payload).digest('hex').substring(0, 32);

  // Constant-time comparison to prevent timing attacks
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig));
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
 * Strips carriage returns and newlines from strings to prevent CRLF Header Injection.
 */
function sanitizeHeader(val) {
  if (!val || typeof val !== 'string') return '';
  return val.replace(/[\r\n]/g, '').trim();
}

module.exports = {
  isSafeUrl,
  isValidMediaUrl,
  createSignedProxyParams,
  verifyProxySignature,
  sanitizeStremioInput,
  sanitizeHeader
};
