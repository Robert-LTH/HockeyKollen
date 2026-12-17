import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { categories } from '../dist/calendar/categories.js';
import { publicUrl, registry, snapshotFile, verified } from './public-calendars.mjs';

assert.equal(registry.schemaVersion, 1);
const paths = new Set();
const registryIds = new Set();
for (const team of registry.teams) {
  assert(!registryIds.has(team.id) && Number.isInteger(team.birthYear));
  registryIds.add(team.id);
  for (const roster of team.rosters) {
    assert.match(roster, /^\/Teams\/Info\/TeamRoster\/\d+#[\w-]+$/);
    assert(!paths.has(roster));
    paths.add(roster);
  }
  for (const source of team.calendars) {
    assert.equal(source.visibility, 'public');
    publicUrl(source.website);
    publicUrl(source.url);
  }
}
for (const { snapshot, team } of verified) {
  const data = JSON.parse(await readFile(snapshotFile(snapshot)));
  assert(Number.isFinite(Date.parse(data.syncedAt)));
  const ids = new Set();
  for (const event of data.events) {
    assert.equal(event.teamId, team.id);
    assert.equal(event.title, categories[event.type]);
    assert.match(event.id, /^[a-f0-9]{64}$/);
    assert(!ids.has(event.id));
    ids.add(event.id);
    assert(Number.isFinite(Date.parse(event.start)));
    assert(Object.keys(event).every(key => ['id', 'source', 'teamId', 'clubId', 'title', 'type',
      'start', 'end', 'allDay', 'status', 'timezone'].includes(key)));
  }
}

