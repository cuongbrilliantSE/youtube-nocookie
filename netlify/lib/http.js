'use strict';

// Shared helpers for the Netlify Functions backing yeutube.xyz and the
// Capacitor apps. Keep this dependency-free: functions are bundled as-is.

const ALLOWED_ORIGINS = new Set([
  'https://yeutube.xyz',
  'https://www.yeutube.xyz',
  'https://jolly-mousse-2aec3a.netlify.app',
  // Capacitor / Ionic WebView origins (Android + iOS).
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost',
  'https://localhost',
]);

function requestOrigin(event) {
  const headers = (event && event.headers) || {};
  return headers.origin || headers.Origin || '';
}

// CORS headers that only reflect origins we actually serve. Requests with no
// Origin (curl, same-origin navigations, server-to-server) get the canonical
// site origin; foreign browser origins get no ACAO header at all, so other
// websites can no longer spend our function quota from their visitors'
// browsers.
function corsHeaders(event, extra) {
  const origin = requestOrigin(event);
  const headers = Object.assign({}, extra);
  if (!origin) {
    headers['Access-Control-Allow-Origin'] = 'https://yeutube.xyz';
  } else if (ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  headers.Vary = 'Origin';
  return headers;
}

// Best-effort in-memory rate limiting. State lives per warm function
// instance, so this is a speed bump against casual abuse and runaway
// clients, not a hard quota. Limits are deliberately generous so shared
// NAT / CGNAT users are not locked out.
const buckets = new Map();

function clientIp(event) {
  const headers = (event && event.headers) || {};
  const direct =
    headers['x-nf-client-connection-ip'] || headers['X-Nf-Client-Connection-Ip'];
  if (direct) return direct;
  const forwarded = headers['x-forwarded-for'] || headers['X-Forwarded-For'] || '';
  return forwarded.split(',')[0].trim() || 'unknown';
}

// Returns null when the request may proceed, or the number of seconds the
// client should wait before retrying.
function rateLimit(event, bucket, limit, windowMs) {
  const now = Date.now();
  const key = bucket + ':' + clientIp(event);
  let entry = buckets.get(key);
  if (!entry || now - entry.start >= windowMs) {
    entry = { start: now, count: 0 };
    buckets.set(key, entry);
    // Opportunistic cleanup so the map cannot grow without bound.
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) {
        if (now - v.start >= windowMs) buckets.delete(k);
      }
    }
  }
  entry.count += 1;
  if (entry.count > limit) {
    return Math.max(1, Math.ceil((entry.start + windowMs - now) / 1000));
  }
  return null;
}

function tooManyRequests(event, retryAfter, json) {
  const headers = corsHeaders(event, {
    'Retry-After': String(retryAfter),
    'Cache-Control': 'no-store',
  });
  if (json) {
    headers['Content-Type'] = 'application/json';
    return {
      statusCode: 429,
      headers,
      body: JSON.stringify({ error: 'Too many requests, please slow down' }),
    };
  }
  headers['Content-Type'] = 'text/plain';
  return { statusCode: 429, headers, body: 'Too many requests' };
}

// fetch with an overall deadline. AbortSignal.timeout also covers reading
// the response body, unlike a timer that is cleared once headers arrive.
function fetchWithTimeout(url, options, timeoutMs) {
  const opts = Object.assign({}, options);
  if (!opts.signal) {
    opts.signal = AbortSignal.timeout(timeoutMs || 10000);
  }
  return fetch(url, opts);
}

module.exports = {
  corsHeaders,
  rateLimit,
  tooManyRequests,
  fetchWithTimeout,
};
