// Discover public team calendars from the federation's exact team contact and
// the club/provider's own directory, never from a guessed team slug.
import { readText, requestOptions } from './providers.js';

const requests = new Map();
let generatedIndex;
const key = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const first = value => key(value).split(' ')[0].replace(/s$/, '');
const age = value => [...new Set([...String(value ?? '').matchAll(/\b[UJ](\d{1,2})(?:[PF])?\b/gi)].map(match => Number(match[1])))];
const variant = value => /\b(?:bla|rod|vit|svart|gron|gul|orange|[ab])\b/i.test(key(value));
const safeSlug = value => typeof value === 'string' && /^[a-z0-9_-]+$/i.test(value);
const publicOptions = () => ({ ...requestOptions(), redirect: 'error' });

async function read(url) {
  return readText(await fetch(url, publicOptions()));
}

export function contactDomains(html, teamName) {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const matches = [...document.querySelectorAll('h3')].filter(node => key(node.textContent) === key(teamName));
  const result = new Set();
  for (const heading of matches) {
    const row = heading.closest('.row');
    if (!row) continue;
    // Do not crawl personal email providers, generic hosts or unrelated domains.
    for (const match of row.textContent.matchAll(/\b[\w.+-]+@([a-z0-9.-]+\.[a-z]{2,})\b/gi)) {
      const domain = match[1].toLowerCase();
      const stem = first(teamName);
      if (stem.length >= 4 && domain.replace(/-/g, '').startsWith(stem)
        && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) result.add(domain);
    }
  }
  return [...result];
}

// A provider link explicitly published on the club's own page is a useful
// navigation hint even if cross-origin requests to that provider are blocked.
export function svenskalagHint(html, teamName, contactOnly = false) {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const contact = [...document.querySelectorAll('h3')].filter(node => key(node.textContent) === key(teamName));
  const roots = contactOnly ? contact.map(node => node.closest('.row')).filter(Boolean) : [document];
  const links = new Set();
  for (const root of roots) for (const node of root.querySelectorAll('a[href], link[rel="canonical"][href]')) {
    try {
      const url = new URL(node.getAttribute('href'));
      if (url.protocol !== 'https:' || !['svenskalag.se', 'www.svenskalag.se'].includes(url.hostname)
        || url.username || url.password || url.port || url.search || url.hash
        || !/^\/[a-z0-9_-]+(?:\/kalender)?\/?$/i.test(url.pathname)) continue;
      if (contactOnly || node.rel === 'canonical' || key(node.textContent).includes(first(teamName))) links.add(url.href);
    } catch { /* Relative or non-web link. */ }
  }
  return links.size === 1 ? { provider: 'svenskalag', website: [...links][0] } : undefined;
}

export function providerSite(html, teamName) {
  // Laget.se's public custom-domain frontend exposes the club site metadata.
  // Read its JSON, not its scripts; never execute provider page content.
  if (!html.includes('.laget.se/Public/Frontend/')) return;
  const match = html.match(/window\.trackingData\s*=\s*(\{[\s\S]*?\});/);
  if (!match) return;
  try {
    const site = JSON.parse(match[1]).site;
    if (/^\d+$/.test(site?.siteId) && first(site.siteName) === first(teamName)) return site.siteId;
  } catch { /* A changed provider format is not evidence. */ }
}

export function menuCandidates(menu) {
  const candidates = new Map();
  function visit(item, depth = 0) {
    if (!item || depth > 8) return;
    if (item.type === 'site' && safeSlug(item.url) && typeof item.name === 'string' && item.name.length <= 160) {
      const url = 'https://cal.laget.se/' + item.url + '.ics';
      candidates.set(url.toLowerCase(), { name: item.name, provider: 'laget-se', url });
    }
    if (Array.isArray(item.children)) for (const child of item.children.slice(0, 100)) visit(child, depth + 1);
  }
  visit(menu?.teamPicker);
  return [...candidates.values()];
}

export function unambiguousCandidate(entry, candidates) {
  const ages = age(entry.league);
  if (ages.length !== 1 || variant(entry.team)) return;
  const sex = value => String(value ?? '').match(/\b[UJ]\d{1,2}([PF])\b/i)?.[1]?.toUpperCase();
  const matches = candidates.filter(candidate => age(candidate.name).length === 1 && age(candidate.name)[0] === ages[0]);
  if (matches.some(candidate => variant(candidate.name) || (sex(entry.league) === 'F' && sex(candidate.name) !== 'F')
    || (sex(entry.league) === 'P' && sex(candidate.name) === 'F'))) return;
  return matches.length === 1 ? matches[0] : undefined;
}

export async function validateAddress(candidate) {
  const url = new URL(candidate.url);
  if (url.protocol !== 'https:' || url.hostname !== 'cal.laget.se' || url.username || url.password
    || url.port || url.search || url.hash || !/^\/[a-z0-9_-]+\.ics$/i.test(url.pathname)) throw new Error('Ogiltig kalenderadress.');
  // Confirm the public address without downloading or persisting activities.
  const response = await fetch(url, { ...publicOptions(), method: 'HEAD' });
  if (!response.ok || !/calendar|octet-stream/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error('Kalenderadressen kunde inte bekräftas.');
  }
  return candidate;
}

async function indexedDiscovery(entry) {
  generatedIndex ??= fetch(new URL('../data/calendar-discovery.json', import.meta.url), requestOptions())
    .then(response => response.ok ? response.json() : null).catch(() => null);
  const index = await generatedIndex;
  if (index?.schemaVersion !== 1) return;
  const result = index.teams?.[JSON.stringify([entry.path, entry.team])];
  if (!result || !result.hint && !result.candidates?.length) return;
  const candidates = Array.isArray(result.candidates) ? result.candidates : [];
  // A verified public URL can still be unreadable by the browser. Svenskalag
  // and other providers are displayed as navigable choices, not live feeds.
  const verified = result.verified;
  if (verified?.provider === 'svenskalag') {
    return { candidates: [], hint: { provider: 'svenskalag', website: verified.website, url: verified.url },
      manual: candidates };
  }
  if (verified?.provider === 'laget-se' && verified.verified) {
    return { candidates: [verified], hint: result.hint, indexed: verified };
  }
  if (candidates.length) return {
    candidates: candidates.filter(item => item.provider === 'laget-se' && item.url),
    manual: candidates.filter(item => item.provider !== 'laget-se'), hint: result.hint
  };
  return;
}

export function discoverTeam(entry) {
  const id = entry.path?.match(/^\/Teams\/Info\/TeamRoster\/(\d+)#[^#]+$/)?.[1];
  if (!id) return Promise.resolve({ candidates: [] });
  const cacheKey = JSON.stringify([entry.team, id]);
  if (!requests.has(cacheKey)) {
    const task = (async () => {
      const indexed = await indexedDiscovery(entry);
      if (indexed) return indexed;
      const html = await read('https://stats.swehockey.se/Teams/Info/Contacts/' + id);
      const direct = svenskalagHint(html, entry.team, true);
      if (direct) return { candidates: [], hint: direct };
      const domains = contactDomains(html, entry.team);
      if (domains.length !== 1) return { candidates: [] };
      const website = 'https://' + domains[0] + '/';
      const fallback = { candidates: [], hint: { website } };
      let home;
      try { home = await read(website); } catch { return fallback; }
      const hint = svenskalagHint(home, entry.team);
      if (hint) return { candidates: [], hint };
      const siteId = providerSite(home, entry.team);
      if (!siteId) return fallback;
      try {
        const menu = JSON.parse(await read('https://www.laget.se/api2/frontpage/' + siteId + '/menu'));
        return { candidates: menuCandidates(menu), hint: { website, provider: 'laget-se' } };
      } catch { return fallback; }
    })().catch(() => ({ candidates: [] }));
    requests.set(cacheKey, task);
    task.then(value => { if (!value.candidates.length && !value.hint) requests.delete(cacheKey); });
  }
  return requests.get(cacheKey);
}
