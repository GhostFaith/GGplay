'use strict';

const crypto = require('crypto');

// Strong secret for HMAC token signing (consistent across all serverless containers)
const PROXY_SECRET = process.env.PROXY_SECRET || (
  process.env.VERCEL_PROJECT_ID
    ? crypto.createHash('sha256').update(process.env.VERCEL_PROJECT_ID).digest('hex')
    : 'ggplay-local-dev-fallback-' + crypto.createHash('sha256').update(__dirname).digest('hex').slice(0, 16)
);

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

    const hostname = parsed.hostname.toLowerCase();

    // Block non-standard ports commonly used for internal services (e.g. redis, elastic, internal db)
    if (parsed.port && !['80', '443', '8080', '8443'].includes(parsed.port)) {
      return false;
    }

    // Check against forbidden host patterns
    for (const pattern of FORBIDDEN_HOST_PATTERNS) {
      if (pattern.test(hostname)) {
        return false;
      }
    }

    // Block numeric IPs disguised in hex/octal or dotless format (e.g. 2130706433 = 127.0.0.1)
    if (/^\d+$/.test(hostname) || /^0x/i.test(hostname)) {
      return false;
    }

    // Block internal / local domain variations
    if (hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      return false;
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

/**
 * Lightweight, zero-dependency in-memory sliding window rate limiter.
 * Designed for serverless and Node.js instances to prevent scraper flooding.
 */
function createRateLimiter({ windowMs = 60000, maxRequests = 30, message = 'Too many requests' } = {}) {
  const ipMap = new Map();
  let opCount = 0;

  return function rateLimitMiddleware(req, res, next) {
    const rawIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || req.socket.remoteAddress || '127.0.0.1';
    
    // Always whitelist local automated test execution
    if (rawIp === '127.0.0.1' || rawIp === '::1' || rawIp === '::ffff:127.0.0.1') {
      return next();
    }

    const now = Date.now();
    opCount++;

    // Periodic purge of expired records
    if (opCount % 50 === 0) {
      for (const [ip, data] of ipMap.entries()) {
        if (now > data.resetTime) {
          ipMap.delete(ip);
        }
      }
    }

    let record = ipMap.get(rawIp);
    if (!record || now > record.resetTime) {
      record = { count: 1, resetTime: now + windowMs };
      ipMap.set(rawIp, record);
      return next();
    }

    record.count++;
    if (record.count > maxRequests) {
      res.setHeader('Retry-After', Math.ceil((record.resetTime - now) / 1000));
      return res.status(429).json({ error: message });
    }

    next();
  };
}

module.exports = {
  isSafeUrl,
  isValidMediaUrl,
  createSignedProxyParams,
  verifyProxySignature,
  sanitizeStremioInput,
  sanitizeHeader,
  createRateLimiter
};
