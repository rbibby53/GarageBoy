'use strict';
// Keeps GarageBoy usable without a connection: the app's own files, and the garage as it was last seen.
// Everything is fetched from the network first; the copies here are only used when that fails.
const SHELL = 'garageboy-shell-v3';
const DATA = 'garageboy-data'; // also cleared by the page on sign-out
const FILES = ['/', '/style.css', '/sprites.js', '/gus.js', '/extras.js', '/obd.js', '/more.js', '/fun.js', '/advance.js', '/app.js',
  '/fonts/press-start-2p.woff2', '/icon.svg', '/icon-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== DATA).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// A weak signal can hang for a long time, so give up on the network after a few seconds.
function fromNetwork(req, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(req, { signal: ctl.signal }).finally(() => clearTimeout(timer));
}
const offline = () => new Response(JSON.stringify({ error: 'no connection' }), { status: 503, headers: { 'Content-Type': 'application/json' } });

async function shell(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fromNetwork(req, 4000);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && (await cache.match('/'))) || offline();
  }
}

// The garage itself. A saved copy is marked so the page can say it is not fresh.
async function state(req) {
  const cache = await caches.open(DATA);
  try {
    const res = await fromNetwork(req, 6000);
    if (res.ok) cache.put('/api/state', res.clone());
    else if (res.status === 401) cache.delete('/api/state');
    return res;
  } catch {
    const saved = await cache.match('/api/state');
    if (!saved) return offline();
    return new Response(await saved.blob(), { status: 200, headers: { 'Content-Type': 'application/json', 'X-GarageBoy-Offline': '1' } });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/api/state') return e.respondWith(state(req));
  if (/^\/(api|auth|calendar)\/|^\/healthz$/.test(url.pathname)) return; // never answered from here
  e.respondWith(shell(req));
});
