'use strict';

// Register the service worker that makes Add to Home Screen feel like an
// app: instant shell from cache, thumbnails/API cached for repeat views,
// and an offline fallback instead of a browser error page.
(function () {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;

  // When a new service worker takes over (a deploy shipped), reload once
  // so the page swaps the whole shell atomically instead of mixing new
  // HTML with cached old CSS/JS until the user reloads twice by hand.
  var hadController = !!navigator.serviceWorker.controller;
  var reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  window.addEventListener('load', function () {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(function (registration) {
        // Check for a newer shell on every open, not just when the
        // browser feels like it (installed home-screen copies especially).
        registration.update().catch(function () {});
      })
      .catch(function () {
        // The site works fine without a service worker; never break the page.
      });
  });
})();
