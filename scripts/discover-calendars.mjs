import { readFile } from 'node:fs/promises';
import { providers } from '../dist/calendar/providers.js';
import { parseCalendar, localStart } from '../dist/calendar/parser.js';
import { fetchPublic, registry } from './public-calendars.mjs';

const index = JSON.parse(await readFile(new URL('../dist/index-data.json', import.meta.url)));
const provider = providers.find(candidate => candidate.id === 'laget-se');

// Start from an explicitly identified official team page. Compare the feed with Swehockey
// evidence and write review results to stdout only.
for (const team of registry.teams) {
  const club = index.clubs.find(([, , path]) => path.includes('/' + team.clubKey + '/'));
  if (!club) continue;
  for (const source of team.calendars.filter(source => source.provider === provider.id && source.visibility === 'public')) {
    try {
      const { text: page } = await fetchPublic(source.website);
      const url = await provider.resolveCalendarUrl(new URL(source.website));
      const { text } = await fetchPublic(url);
      const events = parseCalendar(text, { id: team.id, teamId: team.id, provider: provider.id });
      const evidence = new Set();
      for (const roster of team.rosters) {
        const series = roster.match(/\/(\d+)#/)[1];
        const path = new URL('../dist/matches/' + series + '.json', import.meta.url);
        const data = JSON.parse(await readFile(path));
        for (const [date, matchup] of Array.isArray(data) ? data : data.rows ?? data.games ?? data.matches ?? []) {
          evidence.add(date.slice(0, 10) + ' ' + matchup);
        }
      }
      const matching = events.filter(event => event.pairing && evidence.has(localStart(event.start).slice(0, 10) + ' ' + event.pairing.join(' - '))).length;
      const labelled = page.includes('Team ' + String(team.birthYear).slice(-2));
      console.log(JSON.stringify({ team: team.id, calendarFound: true, matching, labelled,
        review: labelled && matching >= 2 ? 'supporting-evidence' : 'manual-review' }));
    } catch {
      console.log(JSON.stringify({ team: team.id, review: 'unavailable' }));
    }
  }
}

