const shellCache = 'hockeykollen-shell-v2';
const shellFiles = [
  "./calendar-refresh.js",
  "./calendar.js",
  "./calendar/categories.js",
  "./calendar/discovery.js",
  "./calendar/manager.js",
  "./calendar/match-merge.js",
  "./calendar/parser.js",
  "./calendar/providers.js",
  "./calendar/settings.js",
  "./calendar/vendor/ical.js",
  "./club-logos.js",
  "./club-players.js",
  "./data-cache.js",
  "./hockey-tv.js",
  "./league-colors.js",
  "./loading.js",
  "./match-calendar.js",
  "./match-details.js",
  "./notifications.js",
  "./player-history.js",
  "./player-search.js",
  "./player-statistics.js",
  "./search.js",
  "./series.js",
  "./swehockey-matches.js",
  "./app.js",
  "./",
  "./index.html",
  "./style.css",
  "./manifest.webmanifest",
  "./data/team-calendars.json"
];
const shellPaths = new Set(shellFiles.map(path => new URL(path, self.registration.scope).href));

const matchLinks = new URL('./data/calendars/match-links.json', self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(shellCache).then(async cache => {
    const requests = [...shellPaths].map(url => new Request(url, { cache: 'reload' }));
    await cache.addAll(requests);
    await cache.add(matchLinks).catch(() => {});
    await self.skipWaiting();
  }));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || (!shellPaths.has(request.url) && request.url !== matchLinks)) return;
  event.respondWith((async () => {
    const cache = await caches.open(shellCache);
    try {
      const response = await fetch(request, { cache: 'reload' });
      if (response.ok && response.type === 'basic') await cache.put(request, response.clone()).catch(() => {});
      return response;
    } catch {
      return (await cache.match(request)) ?? Response.error();
    }
  })());
});

const cacheName = 'hockeykollen-notifications-v1';
const stateUrl = new URL('notification-state', self.registration.scope);
let queue = Promise.resolve();

self.addEventListener('activate', event => event.waitUntil(Promise.all([
  self.clients.claim(), caches.delete('hockeykollen-shell-v1')
])));

async function updateBadge(count) {
  try {
    if (count) await self.navigator.setAppBadge?.(count);
    else await self.navigator.clearAppBadge?.();
  } catch {
    // Notifications still work on platforms without the Badging API.
  }
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) client.postMessage({ type: 'hockeykollen-badge', count });
}

async function processUpdate({ type, matches }) {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(stateUrl);
  const state = saved ? await saved.json() : { enabled: false, unread: 0, games: {} };
  if (type === 'enable') state.enabled = true;
  if (type === 'disable') {
    state.enabled = false;
    state.unread = 0;
    state.games = {};
  }
  if (type === 'clear') state.unread = 0;

  if (type === 'matches' && state.enabled) {
    const now = Date.now();
    const expiry = now - 3 * 86400000;
    for (const [key, entry] of Object.entries(state.games)) {
      if (entry.seen < expiry) delete state.games[key];
    }
    for (const { key, phase, pairing, score } of matches) {
      const previous = state.games[key]?.phase;
      if (previous === phase || !previous || phase === 'scheduled' || previous === 'final') {
        state.games[key] = { phase: previous === 'final' ? previous : phase, seen: now };
        continue;
      }
      await self.registration.showNotification(phase === 'live' ? 'Matchen är igång' : 'Slutresultat', {
        body: [pairing, score].filter(Boolean).join(' · '),
        icon: new URL('app-icon-192.png', self.registration.scope).href,
        tag: 'match:' + key + ':' + phase,
        data: { type: 'match' }
      });
      state.games[key] = { phase, seen: now };
      state.unread += 1;
      await cache.put(stateUrl, new Response(JSON.stringify(state)));
    }
  }
  if (type !== 'status') await cache.put(stateUrl, new Response(JSON.stringify(state)));
  await updateBadge(state.unread);
  return { enabled: state.enabled, unread: state.unread };
}

function handle(data) {
  const result = queue.then(() => processUpdate(data));
  queue = result.catch(() => {});
  return result;
}

self.addEventListener('message', event => {
  if (!['enable', 'disable', 'clear', 'matches', 'status'].includes(event.data?.type) || !event.ports[0]) return;
  event.waitUntil(handle(event.data).then(
    state => event.ports[0].postMessage(state),
    () => event.ports[0].postMessage({ error: true })
  ));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(Promise.all([
    handle({ type: 'clear' }),
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const app = windows.find(client => client.url.startsWith(self.registration.scope));
      if (app) return app.focus();
      return self.clients.openWindow(self.registration.scope);
    })()
  ]));
});
