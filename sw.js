// Service worker: caches ONLY the static app shell, under a versioned cache name. Old caches are deleted on update.
// No game data, armies, results or replays are ever cached or stored.
const VERSION = 'bdfw-shell-v1.2.0';
const SHELL = [
  './', './index.html', './style.css', './manifest.json',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png',
  './main.js', './balance.js', './rng.js', './settings.js', './nozoom.js', './input.js',
  './terrain.js', './pathing.js', './spatial.js', './units.js', './stats.js', './stances.js',
  './combat.js', './ai.js', './formations.js', './sim.js', './sprites.js', './render.js',
  './audio.js', './build.js', './ui.js', './docks.js', './scenarios.js', './inputlab.js',
  './balance-page.js', './balance-runner.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // cache-first for the shell; network fallback (not written to cache, so nothing else is stored)
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
});
