import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCalendar, localStart } from '../dist/calendar/parser.js';
import { calendarUrl, resolveSubscription, subscriptionLinks } from '../dist/calendar/providers.js';
import { matchingGame } from '../dist/calendar/match-merge.js';
import { publicUrl } from '../scripts/public-calendars.mjs';

const now = new Date('2026-03-01T00:00:00Z');
const subscription = { id: 'my-source', teamId: 'team-one', provider: 'ics' };
const calendar = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hockeykollen Tests//EN',
  ...events.flatMap(fields => ['BEGIN:VEVENT', ...fields, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
const parse = (...events) => parseCalendar(calendar(...events), subscription, now);

test('adapters handle known links and generic HTTPS endpoints with no suffix', async () => {
  for (const [url, provider] of [
    ['webcal://cal.sportadmin.se/sample', 'sportadmin'],
    ['https://cal.svenskalag.se/12345.ics', 'svenskalag'],
    ['https://heja.io/calendar/sample', 'heja'],
    ['https://app.360player.com/calendar/sample', '360player'],
    ['https://calendar.google.com/calendar/ical/a/public/basic.ics', 'google'],
    ['https://outlook.office365.com/owa/calendar/example/calendar.ics', 'outlook'],
    ['https://example.test/endpoint?id=123', 'ics']
  ]) assert.equal((await resolveSubscription(url)).provider, provider);
  assert.deepEqual(await resolveSubscription('https://www.laget.se/TestkopingTeam11'), {
    provider: 'laget-se', url: 'https://cal.laget.se/TestkopingTeam11.ics'
  });
  assert.deepEqual(subscriptionLinks('<a href="webcal://cal.svenskalag.se/12345.ics">Prenumerera</a>', 'https://example.test'),
    ['https://cal.svenskalag.se/12345.ics']);
  assert.throws(() => calendarUrl('http://example.test/schedule'));
  assert.throws(() => calendarUrl('https://name:password@example.test/'));
  assert.throws(() => publicUrl('https://cal.laget.se.example.test/Team.ics'));
  assert.throws(() => publicUrl('https://cal.laget.se/Team.ics?token=secret'));
  assert.throws(() => publicUrl('https://127.0.0.1/Team.ics'));
});

test('weekly recurrence handles Swedish DST, RDATE, EXDATE, rescheduling and cancellation', () => {
  const events = parse(
    ['UID:weekly', 'DTSTART;TZID=Europe/Stockholm:20260322T180000', 'DURATION:PT1H', 'SUMMARY:Träning',
      'CATEGORIES:Isträning', 'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE;TZID=Europe/Stockholm:20260405T180000',
      'RDATE;TZID=Europe/Stockholm:20260419T180000'],
    ['UID:weekly', 'RECURRENCE-ID;TZID=Europe/Stockholm:20260329T180000',
      'DTSTART;TZID=Europe/Stockholm:20260329T193000', 'LOCATION:Nya ishallen', 'SEQUENCE:2'],
    ['UID:weekly', 'RECURRENCE-ID;TZID=Europe/Stockholm:20260329T180000',
      'DTSTART;TZID=Europe/Stockholm:20260329T173000', 'SEQUENCE:1'],
    ['UID:weekly', 'RECURRENCE-ID;TZID=Europe/Stockholm:20260412T180000', 'STATUS:CANCELLED']
  );
  assert.deepEqual(events.map(event => [event.start, event.status]), [
    ['2026-03-22T17:00:00.000Z', 'confirmed'],
    ['2026-03-29T17:30:00.000Z', 'confirmed'],
    ['2026-04-12T16:00:00.000Z', 'cancelled'],
    ['2026-04-19T16:00:00.000Z', 'confirmed']
  ]);
  assert.equal(events[0].type, 'ice-training');
  assert.equal(events[1].location, 'Nya ishallen');
  assert.equal(events[1].title, events[0].title);
  assert.equal(localStart(events[1].start), '2026-03-29 19:30');
});

test('keeps all-day dates, parses duration and rejects non-calendar content', () => {
  const [event] = parse(['UID:day', 'DTSTART;VALUE=DATE:20260605', 'DURATION:P2D', 'SUMMARY:Cup',
    'DESCRIPTION:<script>text only</script>']);
  assert.equal(event.start, '2026-06-05');
  assert.equal(event.end, '2026-06-07');
  assert.equal(event.description, '<script>text only</script>');
  assert.throws(() => parseCalendar('<html/>', subscription, now));
});

test('match merge needs a unique match in the followed team roster', () => {
  const event = { type: 'match', opponent: 'Exempelbyn BK', location: 'Ishallen' };
  const date = '2026-03-05 13:15';
  const team = { clubName: 'Testköping', entries: [{ path: '/Teams/Info/TeamRoster/123#TST' }] };
  const match = { id: '123', side: 'Hemma', game: ['2026-03-05 13:00', 'Testköping - Exempelbyn BK', '', 'Ishallen'] };
  assert.equal(matchingGame(event, date, team, [match, { ...match, id: '124' }]), match);
  assert.equal(matchingGame(event, date, team, [match, { ...match }]), undefined);
  assert.equal(matchingGame(event, '2026-03-05 13:25', team, [match]), undefined);
});

