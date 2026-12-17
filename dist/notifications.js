import { stockholmTime } from './calendar.js';
import { currentSchedule } from './swehockey-matches.js';

const toggle = document.querySelector('#notification-toggle');
const clear = document.querySelector('#notification-clear');
const count = document.querySelector('#notification-count');
const status = document.querySelector('#notification-status');
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const supported = standalone && 'serviceWorker' in navigator && 'Notification' in window;
let registration;
let enabled = false;
let monitoring = false;
let favoriteSeries = new Map();

function showBadge(unread) {
  count.textContent = unread ? `${unread} olästa matchnotiser` : 'Inga olästa matchnotiser';
  clear.hidden = !unread;
  if (unread) navigator.setAppBadge?.(unread).catch(() => {});
  else navigator.clearAppBadge?.().catch(() => {});
}

function showState(state) {
  enabled = state.enabled && Notification.permission === 'granted';
  toggle.textContent = enabled ? 'Stäng av matchnotiser' : 'Aktivera matchnotiser';
  status.textContent = enabled ? 'Notiser är aktiverade medan appen är öppen.'
    : Notification.permission === 'denied' ? 'Tillåt notiser för Hockeykollen i iOS-inställningarna.'
      : 'Aktivera för att få notiser när favoritmatcher börjar eller avslutas medan appen är öppen.';
  showBadge(state.unread);
}

async function workerRequest(data) {
  const installed = await registration;
  const worker = installed.active ?? (await navigator.serviceWorker.ready).active;
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => {
      channel.port1.close();
      reject(new Error('Notification worker did not respond'));
    }, 8000);
    channel.port1.onmessage = event => {
      clearTimeout(timeout);
      channel.port1.close();
      if (event.data.error) reject(new Error('Notification update failed'));
      else resolve(event.data);
    };
    worker.postMessage(data, [channel.port2]);
  });
}

async function checkFavorites() {
  if (!enabled || Notification.permission !== 'granted' || monitoring || document.hidden || !favoriteSeries.size) return;
  monitoring = true;
  try {
    const today = stockholmTime(new Date()).slice(0, 10);
    const matches = new Map();
    const series = favoriteSeries.entries();
    async function worker() {
      for (const [id, teams] of series) {
        const result = await currentSchedule(id, today).catch(() => null);
        if (!result?.liveChecked) continue;
        for (const [date, pairing, score, , , details] of result.rows) {
          if (!date.startsWith(today) || !pairing.split(' - ', 2).some(team => teams.has(team))) continue;
          const phase = details?.live ? 'live' : /^\d+\s*-\s*\d+/.test(score) ? 'final' : 'scheduled';
          const key = `${date}|${pairing}`;
          matches.set(key, { key, phase, pairing, score });
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    if (enabled && matches.size) await workerRequest({ type: 'matches', matches: [...matches.values()] });
  } catch {
    // Retry on the next check while the app is open.
  } finally {
    monitoring = false;
  }
}

export function updateNotificationFavorites(entries) {
  const series = new Map();
  for (const { team, path } of entries) {
    const id = path.match(/\/(\d+)#/)?.[1];
    if (!id) continue;
    if (!series.has(id)) series.set(id, new Set());
    series.get(id).add(team);
  }
  favoriteSeries = series;
  void checkFavorites();
}

if ('serviceWorker' in navigator) {
  registration = navigator.serviceWorker.register('./notifications-worker.js');
  registration.catch(() => {});
}

if (supported) {
  navigator.serviceWorker.addEventListener('message', ({ data }) => {
    if (data?.type === 'hockeykollen-badge') showBadge(data.count);
  });
  workerRequest({ type: 'status' }).then(state => {
    showState(state);
    toggle.hidden = false;
    void checkFavorites();
  }).catch(() => { status.textContent = 'Notiser kunde inte startas. Prova att öppna Hockeykollen igen.'; });

  toggle.addEventListener('click', async () => {
    toggle.disabled = true;
    try {
      if (enabled) {
        showState(await workerRequest({ type: 'disable' }));
      } else if (await Notification.requestPermission() === 'granted') {
        showState(await workerRequest({ type: 'enable' }));
        void checkFavorites();
      } else {
        showState({ enabled: false, unread: 0 });
      }
    } catch {
      status.textContent = 'Notisinställningen kunde inte sparas.';
    } finally {
      toggle.disabled = false;
    }
  });
  clear.addEventListener('click', async () => {
    try {
      showBadge((await workerRequest({ type: 'clear' })).unread);
    } catch {
      status.textContent = 'Ikonsiffran kunde inte nollställas.';
    }
  });
  document.addEventListener('visibilitychange', checkFavorites);
  setInterval(checkFavorites, 120000);
} else {
  status.textContent = standalone ? 'Notiser kräver stöd för systemnotiser i den installerade webbappen.'
    : 'På iPhone och iPad: välj Dela och Lägg till på hemskärmen. Öppna sedan Hockeykollen från hemskärmen.';
}
