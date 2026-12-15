'use strict';

// Bump this version whenever the app shell changes so installed
// home-screen copies pick up the new build instead of serving stale code.
const VERSION = 'yeutube-v1';
const SHELL_CACHE = VERSION + '-shell';
const RUNTIME_CACHE = VERSION + '-runtime';
const IMAGE_CACHE = VERSION + '-images';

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

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  await Promise.all(keys.slice(0, keys.length - maxEntries).map((key) => cache.delete(key)));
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

// API JSON: network-first for fresh results, cached copy when the network
// is slow to fail or the device is offline.
async function apiStrategy(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
      trimCache(RUNTIME_CACHE, MAX_API_ENTRIES);
    }
    return response;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw err;
  }
}

// Thumbnails/avatars never change for a given URL: cache-first.
async function imageStrategy(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES);
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match('/index.html')) || (await cache.match('/'));
      })
    );
    return;
  }

  if (IMAGE_PATHS.includes(url.pathname)) {
    event.respondWith(imageStrategy(request));
  } else if (API_PATHS.includes(url.pathname)) {
    event.respondWith(apiStrategy(request));
  } else if (SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith(shellStrategy(request));
  }
});
