import ICAL from './vendor/ical.js';
import { classify } from './categories.js';
import { maxBytes } from './providers.js';

const stockholm = 'Europe/Stockholm';
const day = 86400000;
const limit = 10000;
const formats = new Map();

function formatter(zone) {
  if (!formats.has(zone)) {
    formats.set(zone, new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }));
  }
  return formats.get(zone);
}

function numericTime(format, date) {
  const parts = Object.fromEntries(format.formatToParts(date).map(({ type, value }) => [type, value]));
  return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute + ':' + parts.second;
}

export function localStart(value) {
  return value.length === 10 ? value : numericTime(formatter(stockholm), new Date(value)).slice(0, 16).replace('T', ' ');
}

function instant(time, zone) {
  if (time.isDate) return time.toString();
  if (time.zone !== ICAL.Timezone.localTimezone) return time.toJSDate().toISOString();
  const local = Date.parse(time.toString() + 'Z');
  const format = formatter(zone || stockholm);
  let adjusted = local;
  for (let attempt = 0; attempt < 3; attempt++) {
    const displayed = Date.parse(numericTime(format, new Date(adjusted)) + 'Z');
    if (displayed === local) break;
    adjusted += local - displayed;
  }
  return new Date(adjusted).toISOString();
}

function zoneOf(component, property) {
  return component.getFirstProperty(property)?.getParameter('tzid');
}

function version(component) {
  return [component.getFirstPropertyValue('sequence') ?? 0,
    component.getFirstPropertyValue('last-modified')?.toString() ?? ''];
}

export function parseCalendar(content, subscription, now = new Date()) {
  if (new TextEncoder().encode(content).length > maxBytes || !/^BEGIN:VCALENDAR\s*$/im.test(content.replace(/^\uFEFF/, ''))) {
    throw new Error('Ogiltig eller för stor ICS-fil.');
  }
  const root = new ICAL.Component(ICAL.parse(content.replace(/^\uFEFF/, '')));
  if (root.name !== 'vcalendar') throw new Error('Ogiltig ICS-fil.');
  const groups = new Map();
  for (const component of root.getAllSubcomponents('vevent')) {
    const event = new ICAL.Event(component);
    if (!event.uid) continue;
    if (!groups.has(event.uid)) groups.set(event.uid, new Map());
    const versions = groups.get(event.uid);
    const key = event.recurrenceId?.toString() ?? '';
    const previous = versions.get(key);
    const [sequence, modified] = version(component);
    const [previousSequence, previousModified] = previous ? version(previous.component) : [-1, ''];
    if (sequence > previousSequence || (sequence === previousSequence && modified >= previousModified)) {
      versions.set(key, event);
    }
  }
  const startRange = new Date(+now - 370 * day).toISOString().slice(0, 10);
  const endRange = new Date(+now + 550 * day).toISOString().slice(0, 10);
  const events = [];
  let iterations = 0;

  for (const versions of groups.values()) {
    const master = versions.get('');
    const emitted = new Set();
    function add(event, original, start, end) {
      if (!start) return;
      const key = original?.toString() ?? '';
      if (emitted.has(key)) return;
      emitted.add(key);
      const component = event.component;
      const zone = zoneOf(component, 'dtstart') ?? (master && zoneOf(master.component, 'dtstart'));
      const normalized = instant(start, zone);
      if (normalized.slice(0, 10) < startRange || normalized.slice(0, 10) > endRange) return;
      const title = event.summary ?? master?.summary ?? 'Aktivitet';
      const description = (event.description ?? master?.description ?? '').slice(0, 12000);
      const labels = component.getAllProperties('categories').flatMap(property => property.getValues());
      const type = classify(labels, title);
      const pairing = title.replace(/^Match\s+/i, '').split(/\s+[-–]\s+/);
      events.push({
        id: JSON.stringify([subscription.id, event.uid, key]), externalId: event.uid,
        source: subscription.provider, teamId: subscription.teamId, clubId: subscription.clubId,
        eventUrl: lagetEventUrl(subscription.url, localStart(normalized), event.uid) ?? calendarLink(description, component.getFirstPropertyValue('url') ?? master?.component.getFirstPropertyValue('url')),
        title: title.slice(0, 300), description, location: (event.location ?? master?.location ?? '').slice(0, 300),
        type, start: normalized, end: end ? instant(end, zoneOf(component, 'dtend') ?? zone) : null,
        allDay: start.isDate, timezone: zone ?? (start.zone === ICAL.Timezone.utcTimezone ? 'UTC' : stockholm),
        status: (component.getFirstPropertyValue('status') ?? master?.component.getFirstPropertyValue('status') ??
          (root.getFirstPropertyValue('method') === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED')).toLowerCase(),
        visibility: (component.getFirstPropertyValue('class') ?? master?.component.getFirstPropertyValue('class') ?? 'PUBLIC').toLowerCase(),
        matchId: null, opponent: title.match(/^(?:Match mot\s+)?(.+?)\s+\((?:hemma|borta)\)$/i)?.[1]
          ?? title.match(/^Match mot\s+(.+)$/i)?.[1] ?? null,
        pairing: type === 'match' && pairing.length === 2 ? pairing : null,
        gatheringTime: description.match(gathering)?.[1] ?? null,
        sequence: version(component)[0], lastModified: version(component)[1] || null, fetchedAt: now.toISOString()
      });
    }
    if (master?.startDate && master.isRecurring()) {
      for (const [key, event] of versions) {
        if (key && event.startDate) master.relateException(event);
      }
      const iterator = master.iterator();
      for (let date; (date = iterator.next());) {
        if (++iterations > limit) throw new Error('Kalendern innehåller för många upprepningar.');
        if (date.toString().slice(0, 10) > endRange) break;
        const exception = versions.get(date.toString()) ?? versions.get(date.convertToZone(ICAL.Timezone.utcTimezone).toString());
        if (exception && !exception.startDate) {
          const end = date.clone();
          end.addDuration(master.duration);
          add(exception, exception.recurrenceId, date, end);
          continue;
        }
        const occurrence = master.getOccurrenceDetails(date);
        add(occurrence.item, exception?.recurrenceId ?? date, occurrence.startDate, occurrence.endDate);
      }
    } else if (master?.startDate) {
      add(master, null, master.startDate, master.endDate);
    }
    for (const [key, event] of versions) {
      if (key) add(event, event.recurrenceId, event.startDate ?? event.recurrenceId, event.startDate ? event.endDate : null);
    }
  }
  return events.sort((left, right) => left.start.localeCompare(right.start));
}

const gathering = /\bsamling(?:stid)?(?:\s+kl\.?)?\s*:?\s*(?:\d{4}-\d{2}-\d{2}[ T])?(\d{1,2}[:.]\d{2})\b/i;

export function lagetEventUrl(feed, date, uid) {
  const slug = feed?.match(/^https:\/\/cal\.laget\.se\/([\w-]+)\.ics$/i)?.[1];
  if (!slug) return;
  const [year, month, day] = date.slice(0, 10).split('-');
  const event = uid?.match(/^(\d+)@laget\.se$/i)?.[1];
  const anchor = event ? '#js-event-' + Number(day) + '-' + event : '';
  return 'https://www.laget.se/' + slug + '/Event/Month/' + year + '/' + Number(month) + anchor;
}

export function calendarLink(description, url) {
  const link = description.match(/Läs mer om matchen\s+(https?:\/\/[^\s<>]+)/i)?.[1];
  for (const candidate of [url, link]) {
    if (!/^https?:\/\//i.test(candidate)) continue;
    try {
      const parsed = new URL(candidate);
      if (parsed.username || parsed.password) continue;
      if (/(^|\.)laget\.se$/i.test(parsed.hostname)) {
        const slug = parsed.pathname.match(/^\/([\w-]+)\/Division\/Game\//i)?.[1];
        if (slug) return 'https://www.laget.se/' + slug + '/Event/Month';
        if (!/^\/[\w-]+\/Event\//i.test(parsed.pathname)) continue;
      }
      if (candidate === url) return parsed.href;
    } catch { /* Ignore malformed calendar links. */ }
  }
}

export function matchCalendarNote(description = '', gatheringTime) {
  const note = description.split(/^Läs mer om matchen\s*$/mi, 1)[0].trim();
  const time = note.match(gathering)?.[1];
  if (time) return note.replace(gathering, 'Samlingstid kl. ' + time.replace('.', ':'));
  return [gatheringTime && 'Samlingstid kl. ' + gatheringTime.replace('.', ':'), note].filter(Boolean).join('\n');
}

