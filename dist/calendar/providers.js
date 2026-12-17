export function calendarUrl(value, base) {
  const url = new URL(value.trim().replace(/^webcal:/i, 'https:'), base);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Ange en HTTPS- eller webcal-adress.');
  url.hash = '';
  return url;
}

export const maxBytes = 4 * 1024 * 1024;

export async function readText(response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    throw new Error('Kalendern kunde inte läsas eller är för stor.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      length += value.length;
      if (length > maxBytes) throw new Error('Kalendern är för stor.');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export const requestOptions = () => ({
  credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(10000)
});

const hasDomain = (url, domain) => url.hostname === domain || url.hostname.endsWith('.' + domain);
const looksLikeFeed = url => /\.ics$/i.test(url.pathname) || /^(?:cal|ical)\./i.test(url.hostname);

export function subscriptionLinks(html, page) {
  const found = new Set();
  for (const match of html.matchAll(/\bhref\s*=\s*["']([^"'<>]+)["']/gi)) {
    const value = match[1].replace(/&amp;/gi, '&');
    try {
      const url = calendarUrl(value, page);
      if (/^webcal:/i.test(value) || looksLikeFeed(url)) found.add(url.href);
    } catch { /* Irrelevant link. */ }
  }
  return [...found];
}

class CalendarProvider {
  constructor(id, name, domains = []) {
    Object.assign(this, { id, name, domains });
  }
  canHandle(url) {
    return this.domains.some(domain => hasDomain(url, domain));
  }
  resolveCalendarUrl(url) { return url; }
  async discover(url) {
    const html = await readText(await fetch(url, requestOptions()));
    return subscriptionLinks(html, url);
  }
  async fetchEvents(url) {
    return readText(await fetch(url, requestOptions()));
  }
}

class LagetSeProvider extends CalendarProvider {
  resolveCalendarUrl(url) {
    if (url.hostname === 'cal.laget.se') return url;
    const slug = url.pathname.split('/')[1];
    if (!/^[\w-]+$/.test(slug)) throw new Error('Ange lagets hemsida på Laget.se.');
    return new URL('https://cal.laget.se/' + slug + '.ics');
  }
}

class WebsiteProvider extends CalendarProvider {
  async resolveCalendarUrl(url) {
    if (looksLikeFeed(url)) return url;
    const links = (await this.discover(url)).filter(link => this.canHandle(new URL(link)));
    if (links.length !== 1) throw new Error('Kopiera lagets prenumerationslänk från kalendersidan.');
    return new URL(links[0]);
  }
}

export const providers = [
  new LagetSeProvider('laget-se', 'Laget.se', ['laget.se']),
  new WebsiteProvider('svenskalag', 'Svenskalag', ['svenskalag.se']),
  new WebsiteProvider('sportadmin', 'SportAdmin', ['sportadmin.se']),
  new CalendarProvider('heja', 'Heja', ['heja.io', 'heja.app']),
  new CalendarProvider('360player', '360Player', ['360player.com']),
  new CalendarProvider('google', 'Google Kalender', ['calendar.google.com']),
  new CalendarProvider('outlook', 'Outlook', ['outlook.com', 'outlook.office.com', 'outlook.office365.com']),
  new CalendarProvider('ics', 'iCalendar')
];

export async function resolveSubscription(value, website = false) {
  const url = calendarUrl(value);
  let provider = providers.find(candidate => candidate.canHandle(url)) ?? providers.at(-1);
  let resolved = url;
  if (website && provider.id === 'ics') {
    const links = await provider.discover(url);
    if (links.length !== 1) throw new Error('Kopiera lagets prenumerationslänk från kalendersidan.');
    resolved = new URL(links[0]);
    provider = providers.find(candidate => candidate.canHandle(resolved)) ?? provider;
  } else if (website || provider.id === 'laget-se') {
    resolved = await provider.resolveCalendarUrl(url);
  }
  return { provider: provider.id, url: resolved.href };
}

