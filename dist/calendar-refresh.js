import { swehockey } from './swehockey-matches.js';

const label = node => node?.textContent.replace(/\s+/g, ' ').trim() ?? '';
const nameKey = name => name.normalize('NFC').toLocaleLowerCase('sv');
const rosterId = path => path.match(/\/(\d+)#/)?.[1];
const clubTeamKey = team => nameKey(team).replace(/ [a-z0-9]$/, '');

async function loadPage(path) {
  const response = await fetch(swehockey + path, {
    cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Swehockey unavailable');
  const page = new DOMParser().parseFromString(await response.text(), 'text/html');
  if (!page.querySelector('h1')) throw new Error('Unexpected Swehockey page');
  return page;
}

function readRoster(page, id) {
  const heading = label(page.querySelector('h1'));
  const title = page.title.split(' | ', 1)[0].trim();
  const league = /\bDM\b/i.test(title) && !/\bDM\b/i.test(heading) ? title : heading;
  return [...page.querySelectorAll('a[id] + table.tblBorderNoPad')].flatMap(table => {
    const team = label(table.querySelector('th.tdTitle'));
    if (!team) return [];
    const path = '/Teams/Info/TeamRoster/' + id + '#' + table.previousElementSibling.id;
    const players = new Map();
    const roster = new Map();
    for (const cell of table.querySelectorAll('td:nth-child(2) > strong')) {
      const [surname, given] = label(cell).split(', ');
      const birthday = label(cell.parentElement.nextElementSibling);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)) continue;
      const displayName = given ? given + ' ' + surname : surname;
      const name = nameKey(displayName);
      roster.set(name, { name: displayName, position: label(cell.parentElement.nextElementSibling?.nextElementSibling) });
      if (!players.has(name)) players.set(name, new Set());
      players.get(name).add(birthday);
    }
    return [{ entry: { league, team, path }, players, roster }];
  });
}

async function collect(items, load) {
  const results = [];
  for (let offset = 0; offset < items.length; offset += 6) {
    results.push(...await Promise.allSettled(items.slice(offset, offset + 6).map(load)));
  }
  return results;
}

export async function discoverFriendlySeries(entries) {
  const teamsBySeries = new Map();
  for (const { path, team } of entries) {
    const id = rosterId(path);
    if (!id) continue;
    if (!teamsBySeries.has(id)) teamsBySeries.set(id, new Set());
    teamsBySeries.get(id).add(team);
  }
  const series = new Map();
  const results = await collect([...teamsBySeries], async ([id, teams]) => {
    const overview = await loadPage('/ScheduleAndResults/Overview/' + id);
    return [...overview.querySelectorAll('option[value]')].flatMap(option => {
      const league = label(option);
      const group = option.value.match(/^\/ScheduleAndResults\/Overview\/(\d+)$/)?.[1];
      return group && /^träningsmatch/i.test(league) ? [{ group, league, teams }] : [];
    });
  });
  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    for (const { group, league, teams } of result.value) {
      if (!series.has(group)) series.set(group, { league, teams: new Set() });
      for (const team of teams) series.get(group).teams.add(team);
    }
  }
  return { series, incomplete: results.some(result => result.status === 'rejected') };
}

export async function discoverCalendarEntries(entries, clubPaths, playerName) {
  const ids = new Set(entries.map(entry => rosterId(entry.path)).filter(Boolean));
  const namesBySeries = new Map();
  let incomplete = !clubPaths.length;
  for (const result of await collect(clubPaths, async ({ name, path }) => {
    const prefix = path.split('/ScheduleAndResults/')[0] + '/ScheduleAndResults/';
    const competitions = page => [...page.querySelectorAll('a[href]')].flatMap(link => {
      const href = link.getAttribute('href');
      if (!href.startsWith(prefix)) return [];
      const id = href.slice(prefix.length).match(/^(?:Overview|Live|Schedule)\/(\d+)$/)?.[1];
      return id ? [{ id, title: label(link) }] : [];
    });
    const main = competitions(await loadPage(path));
    if (!main.length) throw new Error('No club competitions found');
    const dmPages = new Set(main.filter(({ title }) => /\bDM\b/i.test(title)).map(({ id }) => id));
    const extra = await collect([...dmPages], async id =>
      competitions(await loadPage(prefix + 'Overview/' + id)).filter(({ title }) => /\bDM\b/i.test(title)));
    return {
      name,
      ids: new Set([...main, ...extra.flatMap(result => result.value ?? [])].map(({ id }) => id)),
      incomplete: extra.some(result => result.status === 'rejected')
    };
  })) {
    if (result.status === 'rejected') {
      incomplete = true;
      continue;
    }
    incomplete ||= result.value.incomplete;
    for (const id of result.value.ids) {
      ids.add(id);
      if (!namesBySeries.has(id)) namesBySeries.set(id, new Set());
      namesBySeries.get(id).add(nameKey(result.value.name));
    }
  }

  const rosters = [];
  for (const result of await collect([...ids], async id =>
    readRoster(await loadPage('/Teams/Info/TeamRoster/' + id), id))) {
    if (result.status === 'fulfilled') rosters.push(...result.value);
    else incomplete = true;
  }

  const found = new Map(entries.map(entry => [entry.path, entry]));
  const knownPaths = new Set(found.keys());
  const name = playerName && nameKey(playerName);
  const knownRosters = rosters.filter(({ entry }) => knownPaths.has(entry.path));
  const birthdays = new Set(knownRosters
    .flatMap(({ players }) => [...(players.get(name) ?? [])]));

  if (name && birthdays.size !== 1) return { entries, incomplete: true };

  const displayRosters = new Map();
  for (const { entry, players, roster } of rosters) {
    const clubNames = namesBySeries.get(rosterId(entry.path));
    const team = nameKey(entry.team);
    const matchesClub = clubNames?.has(team) || clubNames?.has(clubTeamKey(team));
    const confirmedPlayer = name && players.get(name)?.has([...birthdays][0]);
    const confirmedGroup = name && matchesClub && /grupp|poolspel|\bDM\b/i.test(entry.league) &&
      knownRosters.some(known => {
        if (clubTeamKey(known.entry.team) !== clubTeamKey(team) || !known.players.get(name)?.has([...birthdays][0])) return false;
        const overlap = [...players].filter(([player, dates]) =>
          [...dates].some(date => known.players.get(player)?.has(date))).length;
        return overlap >= 3 && overlap > players.size / 2;
      });
    if (name ? confirmedPlayer || confirmedGroup : matchesClub) {
      found.set(entry.path, entry);
      displayRosters.set(entry.path, roster);
    }
  }
  return { entries: [...found.values()], incomplete, rosters: displayRosters };
}
