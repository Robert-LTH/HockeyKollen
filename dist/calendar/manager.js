import { discoverTeam, unambiguousCandidate, validateAddress } from './discovery.js';
import { matchingGame } from './match-merge.js';
import { calendarLink, lagetEventUrl, localStart, matchCalendarNote, parseCalendar } from './parser.js';
import { maxBytes, providers, requestOptions, resolveSubscription } from './providers.js';

const updates = new Map();
const maxAge = 30 * 60000;
let database;
let registry;
let storageRetryAt = 0;
const discoveredKey = "hockeykollen.public-calendar-addresses.v1";
const selectedTeams = new Map();

export function openStorage() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('hockeykollen-calendars', 1);
    request.onupgradeneeded = () => {
      const records = request.result.createObjectStore('calendars', { keyPath: 'id' });
      records.createIndex('teamId', 'teamId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

// A suspended home-screen app can leave a storage request pending indefinitely.
async function boundedRead(task) {
  // Avoid waiting 1.5 seconds for every subsequent IndexedDB operation
  // when a suspended WebKit storage request has already timed out.
  if (Date.now() < storageRetryAt) throw new Error('Kalenderlagringen svarar inte.');
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(task), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Kalenderlagringen svarar inte.')), 1500);
    })]);
  } catch (error) {
    storageRetryAt = Date.now() + 15000;
    throw error;
  } finally { clearTimeout(timer); }
}

async function transaction(mode, action) {
  const db = await openStorage();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('calendars', mode);
    const request = action(transaction.objectStore('calendars'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

const put = record => transaction('readwrite', store => store.put(record));
const records = id => boundedRead(() => transaction('readonly', store => store.index('teamId').getAll(id)));

function cachedAddresses() {
  try {
    const data = JSON.parse(localStorage.getItem(discoveredKey));
    return Array.isArray(data) ? data.filter(item => item.discovered && item.provider === 'laget-se'
      && /^https:\/\/cal\.laget\.se\/[a-z0-9_-]+\.ics$/i.test(item.url)) : [];
  } catch { return []; }
}

function cacheAddress(record) {
  // Only persist the validated public address, never event contents or private URLs.
  const address = { id: record.id, teamId: record.teamId, clubId: record.clubId, name: record.name,
    provider: record.provider, url: record.url, builtIn: true, discovered: true, disabled: !!record.disabled, events: [] };
  try { localStorage.setItem(discoveredKey, JSON.stringify([...cachedAddresses().filter(item => item.id !== record.id), address])); }
  catch { /* IndexedDB or the in-memory fallback may still be available. */ }
}

export async function removeCalendar(record) {
  await updates.get(record.id);
  if (record.discovered) {
    const disabled = { ...record, disabled: true, events: [] };
    cacheAddress(disabled);
    temporary.set(record.id, { ...disabled, transient: true });
    await boundedRead(() => put(disabled)).catch(() => {});
    return;
  }
  return transaction('readwrite', store => record.builtIn
    ? store.put({ ...record, disabled: true, events: [] }) : store.delete(record.id));
}

async function teamRegistry() {
  registry ??= fetch(new URL('../data/team-calendars.json', import.meta.url), requestOptions())
    .then(response => {
      if (!response.ok) throw new Error('Kalenderregistret kunde inte läsas.');
      return response.json();
    }).then(data => data.teams)
    .catch(() => {
      registry = undefined;
      return [];
    });
  return registry;
}

export async function calendarTeams(entries) {
  const known = await teamRegistry();
  const teams = new Map();
  for (const entry of entries) {
    const verified = known.find(team => team.rosters.includes(entry.path) && team.clubName === entry.team);
    const id = verified?.id ?? JSON.stringify([entry.path, entry.team]);
    if (!teams.has(id)) teams.set(id, {
      id, clubId: verified?.clubKey ?? null, name: verified?.teamName ?? [entry.team, entry.league].filter(Boolean).join(" · "),
      clubName: entry.team, entries: [], calendars: verified?.calendars ?? []
    });
    teams.get(id).entries.push(entry);
  }
  for (const [id, team] of teams) {
    const existing = selectedTeams.get(id);
    const entries = [...new Map([...(existing?.entries ?? []), ...team.entries].map(entry => [entry.path, entry])).values()];
    selectedTeams.set(id, { ...team, entries });
  }
  return [...teams.values()];
}

export async function teamCalendars(team) {
  const addresses = cachedAddresses().filter(item => item.teamId === team.id);
  const local = [...temporary.values()].filter(item => item.teamId === team.id);
  try { return mergeCalendars(team, [...addresses, ...await records(team.id), ...local]); }
  catch { return mergeCalendars(team, [...addresses.map(item => ({ ...item, transient: true })), ...local], true); }
}

const discovery = new Map();

export async function chooseDiscoveredCalendar(team, candidate) {
  await validateAddress(candidate);
  const existing = (await teamCalendars(team)).find(record => record.url === candidate.url);
  if (existing) return existing;
  const record = {
    ...candidate, id: team.id + ':discovered:' + candidate.url, teamId: team.id,
    clubId: team.clubId, builtIn: true, discovered: true, events: []
  };
  cacheAddress(record);
  try { await boundedRead(() => put(record)); }
  catch { const transient = { ...record, transient: true }; temporary.set(record.id, transient); return transient; }
  return record;
}

export function prepareTeamCalendar(team) {
  if (!discovery.has(team.id)) {
    const task = (async () => {
      if (cachedAddresses().some(record => record.teamId === team.id) || (await teamCalendars(team)).length) return { candidates: [] };
      const entry = team.entries[0];
      if (!entry) return { candidates: [] };
      const result = await discoverTeam(entry);
      const { candidates } = result;
      const automatic = result.indexed ?? unambiguousCandidate(entry, candidates);
      if (automatic) {
        try {
          await chooseDiscoveredCalendar(team, automatic);
          return { candidates: [] };
        } catch { /* Let the user choose or import instead. */ }
      }
      return result;
    })().catch(() => ({ candidates: [] }));
    discovery.set(team.id, task);
  }
  return discovery.get(team.id);
}

export async function preparePlayerCalendars(entries) {
  return Promise.all((await calendarTeams(entries)).map(prepareTeamCalendar));
}

const temporary = new Map();
function mergeCalendars(team, stored, transient = false) {
  const saved = new Map(stored.map(record => [record.id, record]));
  for (const calendar of team.calendars) {
    if (calendar.visibility !== 'public' || calendar.verificationStatus !== 'verified') continue;
    const id = team.id + ':' + calendar.id;
    if (!saved.has(id)) saved.set(id, {
      ...calendar, id, teamId: team.id, clubId: team.clubId, builtIn: true, transient, events: []
    });
  }
  return [...saved.values()].map(record => {
    if (record.provider !== 'laget-se' || !record.url) return record;
    // Previously saved feeds contained links to match reports.
    return { ...record, events: record.events.map(event => event.type === 'match'
      ? { ...event, eventUrl: lagetEventUrl(record.url, localStart(event.start), event.externalId) }
      : event) };
  });
}

async function* matchCalendars(game, id) {
  const [home, away] = game[1].split(' - ');
  const known = new Map((await teamRegistry()).map(team => [team.id, { ...team, entries: team.rosters.map(path => ({ path })) }]));
  for (const [teamId, team] of selectedTeams) {
    const previous = known.get(teamId);
    known.set(teamId, { ...previous, ...team, entries: [...(previous?.entries ?? []), ...team.entries] });
  }
  for (const team of known.values()) {
    if (![home, away].includes(team.clubName) || !team.entries.some(entry => entry.path.split('#')[0].endsWith('/' + id))) continue;
    const calendars = await teamCalendars(team);
    const roster = team;
    const candidate = { game, id, side: home === team.clubName ? 'Hemma' : 'Borta' };
    const matches = event => event.type === 'match' && matchingGame(event, localStart(event.start), roster, [candidate]);
    yield { calendars: calendars.filter(record => !record.disabled), matches,
      disabled: calendars.some(record => record.builtIn && record.disabled) ? (team.teamName ?? team.name) : undefined };
  }
}

export async function matchNotes(game, id, force = false) {
  const notes = new Set();
  const sources = new Set();
  let failed = false;
  let url, disabledTeam;
  for await (const { calendars, matches, disabled } of matchCalendars(game, id)) {
    disabledTeam ??= disabled;
    for (let record of calendars) {
      if (record.url) {
        try {
          const missing = !record.events.some(matches) && Date.now() - Date.parse(record.attemptedAt) > 60000;
          record = await syncCalendar(record, force || missing);
        } catch {
          // A storage error must not prevent a direct read of the verified feed.
          try { record = { ...record, ...await load(record), failed: false }; }
          catch { failed = true; }
        }
        if (record.disabled) continue;
        if (record.failed || record.fallback) failed = true;
      }
      for (const event of record.events.filter(matches)) {
        const provider = providers.find(item => item.id === record.provider)?.name ?? 'ICS-fil';
        const note = event.status === 'cancelled' ? provider + ' har markerat aktiviteten som inställd.'
          : matchCalendarNote(event.description, event.gatheringTime);
        url ??= calendarLink(event.description ?? '', event.eventUrl);
        if (note) {
          notes.add(note);
          sources.add(provider);
        }
      }
    }
  }
  return { note: [...notes].join('\n'), sources: [...sources], failed, url, disabledTeam };
}

let publishedLinks;
export async function matchLink(game, id) {
  const [date, matchup] = game;
  for await (const { calendars, matches } of matchCalendars(game, id)) {
    for (const record of calendars) {
      for (const event of record.events.filter(matches)) {
        const url = calendarLink(event.description ?? '', event.eventUrl);
        if (url) return url;
      }
    }
    publishedLinks ??= fetch(new URL('../data/calendars/match-links.json', import.meta.url), requestOptions())
      .then(response => response.json()).catch(() => { publishedLinks = undefined; });
    const entry = (await publishedLinks)?.[[id, date, matchup].join('|')];
    if (entry && calendars.some(record => record.builtIn && record.id === entry.calendar)) {
      return calendarLink('', entry.url);
    }
  }
}

async function load(record) {
  try {
    const provider = providers.find(candidate => candidate.id === record.provider) ?? providers.at(-1);
    const ics = await provider.fetchEvents(new URL(record.url));
    return { events: parseCalendar(ics, record), syncedAt: new Date().toISOString(), fallback: false };
  } catch (error) {
    if (!record.builtIn || !record.snapshot) throw error;
    const response = await fetch(new URL('../data/calendars/' + record.snapshot, import.meta.url), requestOptions());
    if (!response.ok) throw error;
    const { events, syncedAt } = await response.json();
    if (record.syncedAt > syncedAt) throw error;
    return { events, syncedAt, fallback: true };
  }
}

export function syncCalendar(record, force = false) {
  if (record.disabled || !record.url || (!force && Date.now() - Date.parse(record.attemptedAt) < (record.failed || record.fallback ? 60000 : maxAge))) {
    return Promise.resolve(record);
  }
  if (!updates.has(record.id)) {
    const request = (async () => {
      let current;
      try {
        current = record.transient ? temporary.get(record.id)
          : await boundedRead(() => transaction('readonly', store => store.get(record.id)));
      } catch (error) {
        if (!record.builtIn) throw error;
        record = { ...record, transient: true };
        current = temporary.get(record.id);
      }
      if (current?.disabled) return current;
      if (current) {
        record = { ...current, url: record.url };
        if (!force && Date.now() - Date.parse(record.attemptedAt) < (record.failed || record.fallback ? 60000 : maxAge)) return record;
      }
      const attemptedAt = new Date().toISOString();
      let next;
      try {
        next = { ...record, ...await load(record), attemptedAt, failed: false };
      } catch {
        next = { ...record, attemptedAt, failed: true };
      }
      if (record.transient) temporary.set(record.id, next);
      else if (record.builtIn) await boundedRead(() => put(next)).catch(() => temporary.set(record.id, { ...next, transient: true }));
      else await put(next);
      return next;
    })().finally(() => updates.delete(record.id));
    updates.set(record.id, request);
  }
  return updates.get(record.id);
}

export async function addCalendar(team, value, website) {
  const subscription = await resolveSubscription(value, website);
  const existing = (await teamCalendars(team)).find(record => record.url === subscription.url);
  const record = existing ?? {
    id: crypto.randomUUID(), teamId: team.id, clubId: team.clubId, events: [], ...subscription
  };
  if (record.disabled && record.discovered) {
    const enabled = { ...record, disabled: false };
    cacheAddress(enabled);
    temporary.set(record.id, { ...enabled, transient: true });
    await boundedRead(() => put(enabled)).catch(() => {});
    return syncCalendar({ ...enabled, transient: true }, true);
  }
  if (record.disabled) await put({ ...record, disabled: false });
  return syncCalendar({ ...record, disabled: false }, true);
}

export async function importCalendar(team, file, previous) {
  if (file.size > maxBytes) throw new Error('ICS-filen är för stor.');
  const record = { id: previous?.id ?? crypto.randomUUID(), teamId: team.id, clubId: team.clubId,
    provider: 'file', name: file.name.slice(0, 100), syncedAt: new Date().toISOString() };
  record.events = parseCalendar(await file.text(), record);
  await put(record);
}

