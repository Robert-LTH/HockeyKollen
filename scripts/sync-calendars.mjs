import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { categories } from '../dist/calendar/categories.js';
import { parseCalendar } from '../dist/calendar/parser.js';
import { fetchPublic, output, snapshotFile, verified, writeJson } from './public-calendars.mjs';

for (const source of verified) {
  const file = snapshotFile(source.snapshot);
  let previous;
  try { previous = JSON.parse(await readFile(file)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  try {
    const headers = {};
    if (previous?.etag) headers['If-None-Match'] = previous.etag;
    if (previous?.modified) headers['If-Modified-Since'] = previous.modified;
    const { response, text } = await fetchPublic(source.url, headers);
    if (response.status === 304) continue;
    const id = source.team.id + ':' + source.id;
    const parsed = parseCalendar(text, { id, provider: source.provider, teamId: source.team.id, clubId: source.team.clubKey });
    // The static copy contains only standardized activity types, times and status.
    // Unclassified activities, free text, addresses, contact fields and external IDs stay out.
    const events = parsed.filter(event => event.visibility !== 'private' && event.visibility !== 'confidential'
      && !['other', 'meeting', 'match'].includes(event.type)).map(event => ({
      id: createHash('sha256').update(event.id).digest('hex'),
      source: event.source, teamId: event.teamId, clubId: event.clubId,
      title: categories[event.type], type: event.type, start: event.start, end: event.end,
      allDay: event.allDay, status: event.status, timezone: event.timezone
    }));
    if (JSON.stringify(previous?.events) === JSON.stringify(events)) continue;
    await writeJson(file, { syncedAt: new Date().toISOString(), etag: response.headers.get('etag'),
      modified: response.headers.get('last-modified'), events });
  } catch {
    console.error('Calendar sync failed for', source.team.id);
    if (!previous) process.exitCode = 1;
  }
}
await writeJson(new URL('index.json', output), { schemaVersion: 1,
  teams: verified.map(source => ({ id: source.team.id, snapshot: source.snapshot })) });

await import('./sync-match-links.mjs');
