'use strict';

// Bump this version whenever the app shell changes so installed
// home-screen copies drop the old shell cache. Runtime/image caches use
// stable names and expire by age instead, so they survive shell updates.
const VERSION = 'yeutube-v32';
const SHELL_CACHE = VERSION + '-shell';
const RUNTIME_CACHE = 'yeutube-runtime';
const IMAGE_CACHE = 'yeutube-images';

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/index.css',
  '/disguise.css',
  '/app.js',
  '/disguise.js',
  '/recommender.js',
  '/pwa.js',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

const API_PATHS = ['/api/search', '/api/suggest', '/api/related', '/api/channel', '/api/playlist'];
const IMAGE_PATHS = ['/api/thumbnail', '/api/proxy-image'];
const MAX_IMAGE_ENTRIES = 300;
const MAX_API_ENTRIES = 100;
const API_CACHE_FALLBACK_MS = 3500;
const IMAGE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      // Cache each asset independently: one missing file (e.g. icons not
      // generated yet on a plain static host) must not fail the whole
      // install and leave the app with no offline shell at all.
      .then((cache) => Promise.allSettled(SHELL_ASSETS.map((asset) => cache.add(asset))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([SHELL_CACHE, RUNTIME_CACHE, IMAGE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  await Promise.all(keys.slice(0, keys.length - maxEntries).map((key) => cache.delete(key)));
}

function responseAgeMs(response) {
  const date = response && response.headers.get('date');
  const parsed = date ? Date.parse(date) : NaN;
  return Number.isNaN(parsed) ? Infinity : Date.now() - parsed;
}

// App shell: stale-while-revalidate so repeat opens are instant but the
// next open still gets fresh code.
async function shellStrategy(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

// Navigation: serve the cached shell immediately (instant open from the
// home screen, even on slow networks) and refresh it in the background.
async function navigationStrategy(event) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = (await cache.match('/index.html')) || (await cache.match('/'));
  const network = fetch(event.request)
    .then((response) => {
      if (response.ok) cache.put('/index.html', response.clone());
      return response;
    })
    .catch(() => cached);
  if (cached) {
    event.waitUntil(network.catch(() => {}));
    return cached;
  }
  return network;
}

// API JSON: network-first for fresh results, but if the network takes
// longer than the fallback budget and we have a cached copy, serve that
// instead of making the user stare at a spinner. The network request
// still completes in the background and refreshes the cache.
async function apiStrategy(event) {
  const { request } = event;
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);

  const network = fetch(request).then(async (response) => {
    if (response.ok) {
      await cache.put(request, response.clone());
      trimCache(RUNTIME_CACHE, MAX_API_ENTRIES);
    }
    return response;
  });

  if (!cached) return network;

  const fallback = new Promise((resolve) => {
    setTimeout(() => resolve(cached), API_CACHE_FALLBACK_MS);
  });
  const winner = await Promise.race([network.catch(() => cached), fallback]);
  if (winner === cached) {
    event.waitUntil(network.catch(() => {}));
  }
  return winner;
}

// Thumbnails/avatars: cache-first, revalidated after a week so a changed
// thumbnail or avatar eventually shows up.
async function imageStrategy(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached && responseAgeMs(cached) < IMAGE_MAX_AGE_MS) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
      trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES);
    }
    return response;
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigationStrategy(event));
  } else if (IMAGE_PATHS.includes(url.pathname)) {
    event.respondWith(imageStrategy(request));
  } else if (API_PATHS.includes(url.pathname)) {
    event.respondWith(apiStrategy(event));
  } else if (SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith(shellStrategy(request));
  }
});
