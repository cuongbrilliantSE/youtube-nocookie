'use strict';

// Register the service worker that makes Add to Home Screen feel like an
// app: instant shell from cache, thumbnails/API cached for repeat views,
// and an offline fallback instead of a browser error page.
(function () {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;

  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {
      // The site works fine without a service worker; never break the page.
    });
  });
})();
