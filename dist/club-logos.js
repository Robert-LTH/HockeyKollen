import { loadData } from './data-cache.js';

const byDistrict = new Map();
const byName = new Map();
const pendingImages = new Map();
let imageCache;

// Match federation data using exact names or a unique, normalized abbreviation.
// Ambiguous aliases fall back to initials, never another club's badge.
const aliasByDistrict = new Map();
const aliasByName = new Map();

function shortKey(name) {
  return key(name.replace(/\s+(?:HC|HK|IK|IF|HF|IshF|BK|SK|Hockey)(?=\s|$)/gi, '').replace(/s$/i, ''));
}

function addUnique(map, name, url) {
  if (!name) return;
  if (!map.has(name)) map.set(name, url);
  else if (map.get(name) !== url) map.set(name, null);
}

function clubLogo(name, district) {
  const cleanName = name.replace(/\s+(?:Postponed|Cancelled|Canceled)$/i, '');
  const baseName = cleanName.replace(/\s+(?:bl[åa]|r[öo]d|vit|svart|gr[öo]n|gul|orange|DamJ)(?:\s+\d+)?$/i, '');
  for (const label of new Set([cleanName, baseName])) {
    const exact = key(label);
    const direct = (district ? byDistrict.get(`${exact}|${district}`) : byName.get(exact));
    if (direct) return direct;
    if (direct === null) continue;
    const short = shortKey(label);
    const alias = district ? aliasByDistrict.get(`${short}|${district}`) : aliasByName.get(short);
    if (alias) return alias;
  }
}

function openImageCache() {
  imageCache ??= globalThis.caches?.open('hockeykollen-logos-v1').catch(() => null);
  return imageCache;
}

function cacheLogo(cache, url) {
  if (!pendingImages.has(url)) {
    pendingImages.set(url, (async () => {
      if (await cache.match(url)) return;
      const response = await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
        throw new Error('Club logo unavailable');
      }
      await cache.put(url, response);
    })().finally(() => pendingImages.delete(url)));
  }
  return pendingImages.get(url);
}

async function preloadLogos(urls) {
  const cache = await openImageCache();
  if (!cache) return;
  const remaining = urls.values();
  async function worker() {
    for (const url of remaining) {
      try {
        await cacheLogo(cache, url);
      } catch {
        // Other logos can be cached even if the source is temporarily unavailable for this one.
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
}

async function setLogoSource(image, url) {
  const cache = await openImageCache();
  if (cache) {
    try {
      await cacheLogo(cache, url);
      const cached = await cache.match(url);
      if (cached) {
        const objectUrl = URL.createObjectURL(await cached.blob());
        const release = () => {
          URL.revokeObjectURL(objectUrl);
          image.removeEventListener('load', release);
          image.removeEventListener('error', fallback);
        };
        const fallback = () => {
          release();
          image.src = url;
        };
        image.addEventListener('load', release);
        image.addEventListener('error', fallback);
        image.src = objectUrl;
        return;
      }
    } catch {
      // The original image URL remains usable if Cache Storage is unavailable.
    }
  }
  image.src = url;
}

function key(name) {
  return name.normalize('NFC').toLocaleLowerCase('sv').replace(/[^\p{L}\p{N}]+/gu, '');
}

export async function loadClubLogos() {
  try {
    const urls = new Set();
    for (const [name, district, url] of await loadData('club-logos.json')) {
      if (!/^https:\/\/blob\.api\.swehockey\.net\/blob\/[a-z\d.-]+$/i.test(url)) continue;
      urls.add(url);
      const club = key(name);
      addUnique(byDistrict, `${club}|${district}`, url);
      addUnique(byName, club, url);
      const short = shortKey(name);
      if (short) addUnique(aliasByDistrict, `${short}|${district}`, url);
      addUnique(aliasByName, short, url);
    }
    void preloadLogos(urls);
  } catch {
    // Initials remain visible if the image index cannot be loaded.
  }
}

export function teamBadge(name, district, showLogo = true) {
  const badge = document.createElement('span');
  badge.className = 'initials team-badge';
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  if (!showLogo) return badge;
  const url = clubLogo(name, district);
  if (!url) return badge;
  const image = document.createElement('img');
  image.alt = '';
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.className = 'team-logo';
  image.addEventListener('load', () => {
    badge.classList.add('has-logo');
    badge.replaceChildren(image);
  }, { once: true });
  badge.append(image);
  void setLogoSource(image, url);
  return badge;
}
