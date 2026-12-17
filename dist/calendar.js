import { loadData } from './data-cache.js';
import { calendarTeams } from './calendar/manager.js';
import { lagetEventUrl, matchCalendarNote } from './calendar/parser.js';

const url = 'https://cal.laget.se/JIFTeam11.ics';
const team = 'Jonstorps IF IshF';
const pending = new Map();

function localDate(value) {
  const parts = value?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})\d{2}(Z?)$/);
  if (!parts) return '';
  const [, year, month, day, hour, minute, utc] = parts;
  const date = `${year}-${month}-${day} ${hour}:${minute}`;
  if (!utc) return date;
  return stockholmTime(new Date(date.replace(' ', 'T') + 'Z'));
}

export function stockholmTime(date) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short'
  }).format(date);
}

function parseGames(text, feed = url) {
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('Invalid calendar');
  const events = text.replace(/\r?\n[ \t]/g, '').split('BEGIN:VEVENT').slice(1);
  return events.flatMap(event => {
    const fields = new Map();
    for (const line of event.split('END:VEVENT', 1)[0].split(/\r?\n/)) {
      const colon = line.indexOf(':');
      if (colon < 0) continue;
      const field = line.slice(0, colon).split(';', 1)[0];
      fields.set(field, line.slice(colon + 1).replace(/\\([,;\\])/g, '$1'));
    }
    const summary = fields.get('SUMMARY');
    const date = localDate(fields.get('DTSTART'));
    if (!summary?.startsWith('Match ') || !date || fields.get('STATUS') === 'CANCELLED') return [];
    const pairing = summary.slice('Match '.length);
    const [home, away] = pairing.split(' - ');
    if (!away || (home !== team && away !== team)) return [];
    const description = (fields.get('DESCRIPTION') ?? '').replace(/\\n/gi, '\n');
    const note = matchCalendarNote(description);
    const eventUrl = lagetEventUrl(feed, date, fields.get('UID'));
    return [{ note, eventUrl, game: [date, pairing, '', fields.get('LOCATION') ?? ''], end: localDate(fields.get('DTEND')),
      side: home === team ? 'Hemma' : 'Borta', calendarId: fields.get('UID') }];
  });
}

export async function refreshJonstorpCalendar() {
  const response = await fetch(url, {
    cache: 'no-cache', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Calendar unavailable');
  return parseGames(await response.text());
}

export async function jonstorpCalendar(entries) {
  const teams = await calendarTeams(entries);
  const urls = new Set(teams.flatMap(team => team.calendars)
    .filter(calendar => calendar.provider === 'laget-se' && calendar.visibility === 'public'
      && calendar.verificationStatus === 'verified').map(calendar => calendar.url));
  const results = await Promise.allSettled([...urls].map(url => {
    if (!pending.has(url)) pending.set(url, loadData(url, {
      parse: text => parseGames(text, url),
      equivalent: (before, after) => JSON.stringify(before) === JSON.stringify(after),
      request: { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) }
    })
      .catch(error => {
        pending.delete(url);
        throw error;
      }));
    return pending.get(url);
  }));
  return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
}
