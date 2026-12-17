import { readFile } from 'node:fs/promises';
import { matchingGame } from '../dist/calendar/match-merge.js';
import { localStart, parseCalendar } from '../dist/calendar/parser.js';
import { fetchPublic, output, verified, writeJson } from './public-calendars.mjs';

// Publish only reviewed team game URLs keyed by an existing public Swehockey fixture.
const links = {};
for (const source of verified) {
  if (source.provider !== 'laget-se') continue;
  const { team } = source;
  const entries = team.rosters.map(path => ({ path }));
  const games = [];
  for (const path of team.rosters) {
    const id = path.match(/\/(\d+)#/)[1];
    const rows = JSON.parse(await readFile(new URL('../../matches/' + id + '.json', output)));
    for (const game of rows) {
      const [home, away] = game[1].split(' - ');
      if (home !== team.clubName && away !== team.clubName) continue;
      games.push({ game, id, side: home === team.clubName ? 'Hemma' : 'Borta' });
    }
  }
  const { text } = await fetchPublic(source.url);
  const events = parseCalendar(text, { url: source.url, id: source.id, provider: source.provider, teamId: team.id });
  for (const event of events) {
    if (event.visibility !== 'public' || event.status === 'cancelled' || !event.eventUrl) continue;
    if (!event.eventUrl.startsWith(source.website + '/Event/Month/') ||
        !/^https:\/\/www\.laget\.se\/[\w-]+\/Event\/Month\/\d{4}\/\d{1,2}(?:#js-event-\d{1,2}-\d+)?$/.test(event.eventUrl)) continue;
    const match = matchingGame(event, localStart(event.start), { ...team, entries }, games);
    if (!match) continue;
    const key = [match.id, match.game[0], match.game[1]].join('|');
    links[key] = { calendar: team.id + ':' + source.id, url: event.eventUrl };
  }
}
await writeJson(new URL('match-links.json', output), links);
