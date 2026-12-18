import { loadData } from './data-cache.js';
import { normalize } from './player-search.js';
import { playerStatistics } from './player-statistics.js';
import { recentPlayerMatches, seasonLabel, seriesList, setupMatchResults, teamMatchCalendar } from './series.js';
import { historicalSeries, swehockey } from './swehockey-matches.js';

const label = node => node?.textContent.trim().replace(/\s+/g, ' ') ?? '';
const page = path => loadData(swehockey + path, {
  request: { credentials: 'omit' },
  parse: text => new DOMParser().parseFromString(text, 'text/html')
});

async function collect(items, load) {
  const values = [];
  let failed = false;
  for (let i = 0; i < items.length; i += 5) {
    for (const result of await Promise.allSettled(items.slice(i, i + 5).map(load))) {
      if (result.status === 'fulfilled') values.push(...result.value);
      else failed = true;
    }
  }
  return { values, failed };
}

export async function clubDirectory() {
  const home = await page('/');
  const districts = [...new Map([...home.querySelectorAll('a[href]')].flatMap(a => {
    const path = a.getAttribute('href');
    return /^\/District\/[^/]+$/.test(path) ? [[path, label(a)]] : [];
  }))];
  const { values } = await collect(districts, async ([path, name]) =>
    [...(await page(path)).querySelectorAll('option[value]')].flatMap(option =>
      option.value.startsWith(path + '/') && /\/ScheduleAndResults\/Overview\/\d+$/.test(option.value)
        ? [[label(option), name, option.value]] : []));
  if (!values.length) throw new Error('Klubbregistret saknas');
  return [...new Map(values.map(row => [JSON.stringify(row), row])).values()];
}

async function clubTeams(club, year, current) {
  const overview = await page(club.path);
  const prefix = club.path.split('/ScheduleAndResults/')[0];
  const ids = [...new Set([club.path, ...[...overview.querySelectorAll('a[href], option[value]')]
    .map(node => node.getAttribute('href') ?? node.value)].flatMap(path => {
    const match = path?.match(/\/ScheduleAndResults\/(?:Overview|Live|Schedule)\/(\d+)$/);
    return match && (path.startsWith(prefix + '/') || path.startsWith('/ScheduleAndResults/')) ? [match[1]] : [];
  }))];
  const archived = year !== current;
  const groups = archived ? await collect(ids, async id =>
    (await historicalSeries(id, seasonLabel(year, '-'))).map(([group]) => group)) : { values: ids, failed: false };
  const names = team => normalize(team).replace(/ [a-z0-9]$/, '');
  const teams = await collect([...new Set(groups.values)], async id => {
    return (await readTeams(id)).filter(({ entry }) => names(entry.team) === names(club.name));
  });
  return { values: teams.values, failed: groups.failed || teams.failed };
}

async function readTeams(id) {
  const path = '/Teams/Info/TeamRoster/' + id;
  const doc = await page(path);
  if (!doc.querySelector('h1')) throw new Error('Swehockey svarade utan truppsida');
  return [...doc.querySelectorAll('a[id] + table.tblBorderNoPad')].flatMap(table => {
    const team = label(table.querySelector('th.tdTitle'));
    const players = [...table.querySelectorAll('td:nth-child(2) > strong')].map(cell =>
      ({ name: label(cell).replace(/^(.+?), (.+)$/, '$2 $1'), position: label(cell.parentElement.nextElementSibling?.nextElementSibling) }));
    return [{ entry: { team, league: label(doc.querySelector('h1')), path: path + '#' + table.previousElementSibling.id }, players }];
  });
}

function select(label, panel) {
  const field = document.createElement('label');
  field.className = 'search-season';
  const input = document.createElement('select');
  field.append(label, input);
  panel.append(field);
  return input;
}

export function mountClubPlayers(club, year, current, favorite, { open = false, refreshAll = false } = {}) {
  const panel = document.createElement('section');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = 'Hämtar lag från Swehockey…';
  panel.append(status);
  void clubTeams(club, year, current).then(({ values, failed }) => {
    if (!panel.isConnected) return;
    status.textContent = failed ? 'Vissa trupper kunde inte hämtas.' : values.length ? '' : 'Inga lag hittades för säsongen.';
    if (!values.length) return;
    const team = select('Lag och serie', panel);
    const player = select('Spelare i truppen', panel);
    const result = document.createElement('section');
    const calendarSlot = document.createElement('div');
    calendarSlot.className = 'club-match-calendar';
    panel.append(calendarSlot, result);
    team.add(new Option('Alla lag', ''));
    values.forEach(({ entry }, i) => team.add(new Option(entry.team + ' · ' + entry.league, i)));
    function updateTeam() {
      result.replaceChildren();
      const selected = team.value === '' ? undefined : values[team.value];
      const entries = selected ? [selected.entry] : values.map(({ entry }) => entry);
      const wasOpen = calendarSlot.firstElementChild?.open ?? open;
      const calendar = clubCalendar(entries, year, current, {
        clubPaths: selected ? undefined : [club],
        discoverOnRefresh: !selected,
        refreshAll
      });
      calendarSlot.replaceChildren(calendar);
      calendar.open = wasOpen;
      player.replaceChildren(new Option('Välj spelare', ''));
      const players = selected?.players ?? [];
      player.disabled = !players.length;
      players.filter(person => person.name).forEach((person, i, roster) => {
        const sameName = roster.filter(p => p.name === person.name).length;
        if (sameName === 1) player.add(new Option(person.name, person.name));
      });
      if (players.some(person => players.filter(p => p.name === person.name).length > 1)) {
        result.textContent = 'Spelare med identiska namn i samma trupp kan inte väljas.';
      }
    }
    team.addEventListener('change', updateTeam);
    player.addEventListener('change', () => {
      result.replaceChildren();
      if (!player.value || team.value === '') return;
      const { entry, players } = values[team.value];
      result.append(favorite({ name: player.value, entry, year }), playerPanel(player.value, entry, players, year, current, { showCalendar: false }));
    });
    updateTeam();
  }).catch(() => { status.textContent = 'Lagen kunde inte hämtas från Swehockey. Ladda om sidan och försök igen.'; });
  return panel;
}

function clubCalendar(entries, year, current, options) {
  if (year === current) return teamMatchCalendar(entries, { ...options, season: year });
  const calendar = document.createElement('details');
  calendar.className = 'series-panel upcoming-panel';
  const heading = document.createElement('summary');
  heading.className = 'series-heading';
  heading.textContent = 'Matchkalender';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  calendar.append(heading, status);
  const search = setupMatchResults(calendar, { showCalendar: true, showPlayerNote: false });
  calendar.addEventListener('toggle', function load() {
    if (!calendar.open) return;
    calendar.removeEventListener('toggle', load);
    void search(year, { entries: [], teams: new Set(), leagueIds: new Set(), playerEntries: entries }, true);
  });
  return calendar;
}

function playerPanel(name, entry, players, year, current, { showCalendar = true } = {}) {
  const result = document.createElement('section');
  const selected = { name, entries: [entry] };
  const rosters = new Map([[entry.path, new Map(players.map((person, i) => [i, person]))]]);
  const stats = playerStatistics(selected, rosters, { historical: year !== current, live: true });
  const matches = document.createElement('section');
  const scheduleStatus = document.createElement('p');
  scheduleStatus.setAttribute('role', 'status');
  matches.append(scheduleStatus);
  result.append(stats.total, recentPlayerMatches(selected.name, [entry], { season: year, includeFriendlies: false }));
  if (showCalendar) result.append(matches);
  result.append(seriesList([entry], rosters, stats.forGroup));
  if (!showCalendar) return result;
  if (year === current) result.append(teamMatchCalendar([entry], { player: true, playerName: selected.name }));
  const search = setupMatchResults(matches, { showCalendar: true });
  void search(year, { entries: [], teams: new Set(), leagueIds: new Set(), playerEntries: [entry] }, true);
  return result;
}

export function mountSavedPlayer({ name, entry, year }, current) {
  const panel = document.createElement('section');
  panel.setAttribute('role', 'status');
  panel.textContent = 'Hämtar spelarens trupp…';
  const id = entry.path.match(/^\/Teams\/Info\/TeamRoster\/(\d+)#[^#]+$/)?.[1];
  if (!id) { panel.textContent = 'Ogiltig trupp.'; return panel; }
  void readTeams(id).then(teams => {
    const roster = teams.find(team => team.entry.path === entry.path && team.entry.team === entry.team);
    if (!roster || roster.players.filter(player => player.name === name).length !== 1) {
      panel.textContent = 'Spelaren kunde inte identifieras i den sparade truppen.';
      return;
    }
    if (!panel.isConnected) return;
    panel.replaceWith(playerPanel(name, roster.entry, roster.players, year, current));
  }).catch(() => { panel.textContent = 'Truppen kunde inte hämtas från Swehockey.'; });
  return panel;
}
