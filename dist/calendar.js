import { calendarTeams, syncCalendar, teamCalendars } from './calendar/manager.js';
import { localStart, matchCalendarNote } from './calendar/parser.js';

export function stockholmTime(date) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short'
  }).format(date);
}

// Read calendars configured for the selected rosters; no club or provider is special.
export async function calendarMatches(entries) {
  const results = await Promise.allSettled((await calendarTeams(entries)).map(async team => {
    const calendars = await teamCalendars(team);
    const records = await Promise.allSettled(calendars.filter(record => !record.disabled)
      .map(record => syncCalendar(record)));
    return records.flatMap(result => {
      if (result.status !== 'fulfilled') return [];
      const record = result.value;
      return record.events.flatMap(event => {
        if (event.type !== 'match' || event.status === 'cancelled' || !event.pairing || event.allDay) return [];
        const [home, away] = event.pairing;
        if (home !== team.clubName && away !== team.clubName) return [];
        return [{ note: matchCalendarNote(event.description, event.gatheringTime), eventUrl: event.eventUrl,
          game: [localStart(event.start), home + ' - ' + away, '', event.location],
          end: event.end && localStart(event.end), side: home === team.clubName ? 'Hemma' : 'Borta',
          calendarId: event.id, provider: record.provider }];
      });
    });
  }));
  return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
}
