import { client } from './swehockey.generated.js';
import { loadData } from './data-cache.js';

const byDistrict = new Map();
const byName = new Map();
const pendingImages = new Map();
let imageCache;

// The federation's district captions are sometimes shorter than its team names.
const districtAliases = new Map([
  ['Borås HC', ['Borås', 'Västergötland']],
  ['Borlänge HF', ['Borlänge', 'Dalarna']],
  ['Enköpings SK HK', ['Enköping', 'Uppland']],
  ['Halmstad Hammers HC', ['Hammers', 'Skåne']],
  ['IFK Arboga', ['Arboga', 'Västmanland']],
  ['IF Sundsvall Hockey', ['Sundsvall', 'Medelpad']],
  ['IF Troja-Ljungby', ['Troja/Ljungby', 'Småland']],
  ['Kalmar HC', ['Kalmar', 'Småland']],
  ['Kils AIK', ['Kils AIK IK', 'Värmland']],
  ['Kristianstads IK', ['Kristianstad', 'Skåne']],
  ['Mariestad BoIS HC', ['Mariestad', 'Västergötland']],
  ['Mörrums GoIS IK', ['Mörrum', 'Blekinge']],
  ['Nacka HK', ['Nacka', 'Stockholm']],
  ['Nyköpings SK', ['Nyköping', 'Södermanland']],
  ['Piteå HC', ['Piteå', 'Norrbotten']],
  ['SK Lejon', ['Lejon', 'Västerbotten']],
  ['Strömsbro IF', ['Strömsbro', 'Gästrikland']],
  ['Tyringe SoSS', ['Tyringe', 'Skåne']],
  ['Valbo HC', ['Valbo', 'Gästrikland']],
  ['Västerås IK', ['Västerås', 'Västmanland']],
  ['Östersunds IK', ['Östersund', 'Jämtl. Härjedalen']]
].map(([name, target]) => [key(name), target]));

// This image is published by AK Ishockey via its official club page.
const akLogo = 'https://www.holdsport.dk/media/W1siZiIsIjIwMjMvMTEvMDgvMzgxNGFzZDY2N19BS19wb3NfcnVuZC5wbmciXSxbInAiLCJ0aHVtYiIsIjYwMHgiXV0=?sha=62bd334aec00ed84';

function clubLogo(name, district) {
  const cleanName = name.replace(/\s+(?:Postponed|Cancelled|Canceled)$/i, '');
  const baseName = cleanName.replace(/\s+(?:bl[åa]|r[öo]d|vit|svart|gr[öo]n|gul|orange|DamJ)(?:\s+\d+)?$/i, '');
  for (const candidate of new Set([key(cleanName), key(baseName)])) {
    const direct = byDistrict.get(`${candidate}|${district}`) ?? byName.get(candidate);
    if (direct) return direct;
    const alias = districtAliases.get(candidate);
    if (alias && (!district || alias[1] === district)) {
      const mapped = byDistrict.get(`${key(alias[0])}|${alias[1]}`);
      if (mapped) return mapped;
    }
    if (candidate === 'akdanmark') return akLogo;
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
      const response = await client.getClubLogo(new URL(url).pathname.slice('/blob/'.length), {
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
  const officialImage = new Image();
  officialImage.referrerPolicy = 'no-referrer';
  officialImage.src = akLogo;
  try {
    const urls = new Set();
    for (const [name, district, url] of await loadData('club-logos.json')) {
      if (!/^https:\/\/blob\.api\.swehockey\.net\/blob\/[a-z\d.-]+$/i.test(url)) continue;
      urls.add(url);
      const club = key(name);
      byDistrict.set(`${club}|${district}`, url);
      if (!byName.has(club)) byName.set(club, url);
      else if (byName.get(club) !== url) byName.set(club, null);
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
  if (url === akLogo) image.src = url;
  else void setLogoSource(image, url);
  return badge;
}
