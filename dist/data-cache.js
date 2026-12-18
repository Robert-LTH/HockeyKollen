const cacheName = 'hockeykollen-data-v1';
const checkedHeader = 'x-hockeykollen-checked-at';
const listeners = new Set();
let preferNetwork = false;

export function refreshDataOnLoad() {
  preferNetwork = true;
}

export function onCacheStatus(listener) {
  listeners.add(listener);
}

function report(status) {
  for (const listener of listeners) listener(status);
}

async function readCache(cache, key, parse) {
  try {
    const response = await cache?.match(key);
    if (!response) return null;
    const text = await response.text();
    return { text, data: parse(text), checkedAt: response.headers.get(checkedHeader) };
  } catch {
    return null;
  }
}

export async function loadData(path, { parse = JSON.parse, request = {}, fresh = false, equivalent } = {}) {
  const key = new URL(path, document.baseURI).href;
  const cache = await globalThis.caches?.open(cacheName).catch(() => null);
  const saved = await readCache(cache, key, parse);
  if (saved) report({ path, checkedAt: saved.checkedAt });

  async function refresh() {
    const response = await fetch(key, { cache: 'no-cache', signal: AbortSignal.timeout(12000), ...request });
    if (!response.ok) throw new Error(`Data unavailable (${response.status})`);
    const text = await response.text();
    const sameText = saved?.text === text;
    const data = sameText ? saved.data : parse(text);
    const changed = !!saved && !sameText && !equivalent?.(saved.data, data);
    const checkedAt = new Date().toISOString();
    let stored = false;
    if (cache) {
      try {
        await cache.put(key, new Response(text, { headers: { [checkedHeader]: checkedAt } }));
        stored = true;
      } catch {
        // A full or disabled cache should not prevent access to live data.
      }
    }
    report({
      path,
      checkedAt: preferNetwork || !changed || stored ? checkedAt : saved.checkedAt,
      changed: !preferNetwork && changed && stored
    });
    return data;
  }

  if (!saved || fresh) return refresh();
  if (preferNetwork) {
    return refresh().catch(() => {
      report({ path, offline: true });
      return saved.data;
    });
  }
  refresh().catch(() => report({ path, offline: true }));
  return saved.data;
}
