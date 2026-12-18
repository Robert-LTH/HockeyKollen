import { test, expect } from 'playwright/test';

test('a selected club can configure a calendar without a preconfigured club', async ({ page }) => {
  await page.route('**/data/team-calendars.json', route => route.fulfill({ json: { schemaVersion: 1, teams: [] } }));
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { calendarTeams, addCalendar, teamCalendars, matchNotes } = await import('/calendar/manager.js');
    const { calendarMatches } = await import('/calendar.js');
    const club = 'Fiktiva Klubben HC';
    const opponent = 'Fiktiva Motståndarna IK';
    const day = new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10);
    const time = day + ' 10:00';
    const entries = [{ team: club, league: 'U16', path: '/Teams/Info/TeamRoster/90001#FIK' }];
    const initial = await calendarTeams(entries);
    const source = 'https://calendar.test/fiktiv.ics';
    const original = window.fetch.bind(window);
    window.fetch = (input, options) => {
      if (String(input) !== source) return original(input, options);
      return Promise.resolve(new Response(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:fixture',
        `DTSTART;TZID=Europe/Stockholm:${day.replaceAll('-', '')}T100000`,
        `SUMMARY:Match ${club} - ${opponent}`, 'DESCRIPTION:Samlingstid kl. 09:00', 'END:VEVENT','END:VCALENDAR'].join('\r\n'), { headers: { 'Content-Type': 'text/calendar' } }));
    };
    await addCalendar(initial[0], source);
    const records = await teamCalendars(initial[0]);
    const matches = await calendarMatches(entries);
    const notes = await matchNotes([time, club + ' - ' + opponent, '', ''], '90001');
    return { club: initial[0].clubName, predefined: initial[0].calendars.length, recordCount: records.length,
      match: matches[0]?.game[1], note: notes.note };
  });
  expect(result).toEqual({ club: 'Fiktiva Klubben HC', predefined: 0, recordCount: 1,
    match: 'Fiktiva Klubben HC - Fiktiva Motståndarna IK', note: expect.stringContaining('09:00') });
});
