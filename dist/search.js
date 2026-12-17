import { discoverCalendarEntries } from './calendar-refresh.js';
import { stockholmTime } from './calendar.js';
import { loadClubLogos, teamBadge } from './club-logos.js';
import { playerStatistics, playerStatisticsPanel } from './player-statistics.js';
import { recentPlayerMatches, seriesList, seasonLabel, seasonStart, seriesLabel, setupMatchResults, teamMatchCalendar } from './series.js';
import { loadData, onCacheStatus, refreshDataOnLoad } from './data-cache.js';
import { updateNotificationFavorites } from './notifications.js';

import { normalize } from './player-search.js';
import { indexPlayers, loadPlayerHistory } from './player-history.js';

const input = document.querySelector('#query');
const season = document.querySelector('#match-season');
const currentSeason = seasonStart(stockholmTime(new Date()));
function fillSeasons(select) {
  for (let year = currentSeason; year >= 2000; year--) {
    select.add(new Option(seasonLabel(year), year));
  }
}
fillSeasons(season);
const matchResults = setupMatchResults(document.querySelector('#match-results'));
let view;
const favoriteKey = 'hockeykollen.favorites.v1';
const results = document.querySelector('#results');
const cacheStatus = document.querySelector('#data-cache-status');
const cacheRefresh = document.querySelector('#data-cache-refresh');
const cacheChecked = document.querySelector('#data-cache-checked');
const unavailable = new Set();
let newerData = false;
const restoredSearch = history.state?.search;
const restoredViews = new Map((restoredSearch?.views ?? []).map(view => [view.key, view]));
if (restoredSearch?.refresh) refreshDataOnLoad();

onCacheStatus(({ path, checkedAt, changed, offline }) => {
  if (checkedAt && path === 'index-data.json') {
    const checked = new Date(checkedAt).toLocaleString('sv-SE', {
      dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm'
    });
    cacheChecked.textContent = `Sökregistret senast hämtat ${checked}`;
  }
  if (offline) unavailable.add(path);
  else unavailable.delete(path);
  if (changed) newerData = true;
  cacheStatus.hidden = !newerData && !unavailable.size;
  cacheRefresh.textContent = newerData ? 'Visa senaste uppgifter' : 'Uppdatera uppgifter';
  cacheStatus.textContent = [
    newerData && 'Ny information har hämtats.',
    unavailable.size && 'Sparade uppgifter visas där hämtningen misslyckades.'
  ].filter(Boolean).join(' ');
});

function reloadApp() {
  const views = [...document.querySelectorAll('.player-details[open]')].map(card => ({
    key: card.dataset.viewKey,
    series: card.querySelector('.series-button[aria-expanded="true"]')?.dataset.seriesId,
    sectionOpen: card.querySelector('.series-list-panel')?.open,
    calendarOpen: card.querySelector('.upcoming-panel')?.open
  }));
  history.replaceState({ ...history.state, search: { value: input.value, season: season.value, filter, submitted, views, refresh: true } }, '');
  location.reload();
}
cacheRefresh.addEventListener('click', reloadApp);
document.querySelector('#app-refresh').addEventListener('click', reloadApp);

let rows;
let matchEntries;
let indexDigest;
let currentPlayers;
let selectedArchive;
let archiveUnavailable = false;
let archiveSelection = 0;
const archivesBySeason = new Map();
let favorites = [];
try {
  const saved = JSON.parse(localStorage.getItem(favoriteKey) ?? '[]');
  if (Array.isArray(saved)) favorites = saved.filter(item => item && typeof item.name === 'string');
} catch {
  // Search remains available when storage is disabled.
}
const rosters = new Map();
let failed = false;
let filter = 'all';
let submitted = false;
const cardSeasonViews = new WeakMap();
const favoriteSeasons = new Map();
let limit = 30;

function favoriteMatches(saved, row) {
  if (saved.type !== row.type || saved.name !== row.name) return false;
  if (row.type === 'clubs') return saved.district === row.details;
  return (!!indexDigest && saved.indexDigest === indexDigest && saved.identity != null && saved.identity === row.identity)
    || (Array.isArray(saved.paths) && row.entries.some(entry => saved.paths.includes(entry.path)));
}

function renderFavorites() {
  const selected = favorites.flatMap(saved => {
    const match = rows?.find(row => favoriteMatches(saved, row))
      ?? [...(archivesBySeason.get(saved.season)?.people.values() ?? [])].find(row => favoriteMatches(saved, row));
    return match ? [match] : [];
  });
  view.favorites(selected.map(row => resultCard(row, 'favorites')));
  updateNotificationFavorites(selected.flatMap(row => row.type === 'players'
    ? currentPlayers?.get(row.identity)?.entries ?? [] : row.entries));
}

function resultIdentity(row) {
  return JSON.stringify([row.type, row.name, row.identity ?? row.details]);
}

function resultCard(row, section = 'results', keepOpen = false) {
  return {
    id: resultIdentity(row), name: row.name, details: row.details, club: row.type === 'clubs',
    saved: favoriteIndex(row) >= 0,
    toggle: () => toggleFavorite(row, section),
    mount: (details, seasonSelect) => mountDetails(row, section, keepOpen, details, seasonSelect)
  };
}

function mountDetails(row, section, keepOpen, details, favoriteSeason) {
  const link = details.querySelector('summary');
  const meta = link.querySelector('small');
  link.prepend(teamBadge(row.name, row.details, row.type === 'clubs'));
  details.dataset.viewKey = JSON.stringify([section, row.type, row.name, row.details, row.entries[0]?.path]);
  const restored = restoredViews.get(details.dataset.viewKey);
  if (restored) restoredViews.delete(details.dataset.viewKey);
  if (favoriteSeason) {
    fillSeasons(favoriteSeason);
    favoriteSeason.value = String(favoriteSeasons.get(details.dataset.viewKey) ?? season.value);
    favoriteSeason.addEventListener('change', () => {
      favoriteSeasons.set(details.dataset.viewKey, Number(favoriteSeason.value));
      renderSeason();
    });
  }
  let renderedSeason;
  let statisticsPanel;
  function renderSeason() {
    const selectedSeason = favoriteSeasons.get(details.dataset.viewKey) ?? Number(season.value);
    if (favoriteSeason) favoriteSeason.value = String(selectedSeason);
    if (!details.open || renderedSeason === selectedSeason) return;
    renderedSeason = selectedSeason;
    while (link.nextSibling) link.nextSibling.remove();
    const historical = selectedSeason !== currentSeason;
    const currentPlayer = row.type === 'players' && !historical ? currentPlayers.get(row.identity) : undefined;
    let historicalPlayer;
    if (row.type === 'players') {
      meta.textContent = currentPlayer?.details ?? '';
      if (historical) {
        meta.textContent = 'Kontrollerar säsongens trupper…';
        historicalPlayer = getArchive(selectedSeason).then(archive => ({
          player: archive?.people.get(row.identity), archive,
          status: archive ? 'Spelarens lag och grupp kunde inte bekräftas i säsongens trupper.'
            : 'Historiska spelartrupper saknas för säsongen.'
        })).catch(() => ({ status: 'Säsongens spelartrupper kunde inte hämtas.' }));

      }
    }
    const statistics = currentPlayer ? playerStatistics(currentPlayer, rosters) : undefined;
    statisticsPanel = row.type === 'players' ? statistics?.total ?? playerStatisticsPanel(
      historical ? 'Kontrollerar säsongens spelartrupper…' : 'Ingen spelartrupp hittades för säsongen.'
    ) : undefined;
    if (statisticsPanel) link.after(statisticsPanel);
    const livePanel = currentPlayer ? document.createElement('section') : undefined;
    if (livePanel) statisticsPanel.after(livePanel);
    if (historicalPlayer) {
      const pendingPanel = statisticsPanel;
      historicalPlayer.then(({ player, status, archive }) => {
        if (pendingPanel !== statisticsPanel || !pendingPanel.isConnected) return;
        meta.textContent = player?.details ?? status;
        if (!player) {
          pendingPanel.querySelector('[role="status"]').textContent = status;
          return;
        }

        const historicalRosters = new Map(player.entries.map(entry => [entry.path, new Map()]));
        for (const candidate of archive.people.values()) {
          if (candidate.name !== player.name) continue;
          for (const entry of candidate.entries) historicalRosters.get(entry.path)?.set(candidate.identity, candidate);
        }
        const { total } = playerStatistics(player, historicalRosters, { historical: true });
        pendingPanel.replaceWith(total);
        statisticsPanel = total;
        details.append(seriesList(player.entries, historicalRosters));
      });
    }
    if (!historical) {
      const calendar = teamMatchCalendar(row.type === 'players' ? currentPlayer?.entries ?? [] : row.entries, {
        livePanel,
        player: row.type === 'players',
        playerName: currentPlayer?.name,
        clubPaths: calendarClubPaths(row, currentPlayer),
        refreshAll: !!restored && restoredSearch.refresh
      });
      details.append(calendar);
      if (restored?.calendarOpen) calendar.open = true;
    }
    if (historical) {
      const panel = document.createElement('details');
      panel.className = 'series-panel favorite-match-season';
      const title = 'Matchkalender för vald säsong';
      panel.setAttribute('aria-label', title);
      const summary = document.createElement('summary');
      summary.className = 'series-heading';
      summary.textContent = title;
      const message = document.createElement('p');
      message.setAttribute('role', 'status');
      panel.append(summary, message);
      details.append(panel);
      panel.addEventListener('toggle', async function load() {
        if (!panel.open) return;
        panel.removeEventListener('toggle', load);
        const search = setupMatchResults(panel, { showCalendar: true });
        if (row.type === 'clubs') {
          const teams = new Set(row.entries.map(entry => normalize(entry.team)));
          search(selectedSeason, { entries: row.entries, teams, leagueIds: new Set() }, true);
          return;
        }

        let player = currentPlayer;
        let playerStatus;
        if (historicalPlayer) {
          message.textContent = 'Söker i säsongens publicerade trupper…';
          const confirmed = await historicalPlayer;
          player = confirmed.player;
          if (!player) playerStatus = confirmed.status;
        }
        if (!panel.isConnected) return;
        if (player) {
          const list = document.createElement('ul');
          list.className = 'confirmed-player-groups';
          list.setAttribute('aria-label', 'Spelarens lag och grupper i säsongens trupper');
          for (const { team, league, path } of player.entries) {
            const item = document.createElement('li');
            const rosterLink = document.createElement('a');
            rosterLink.href = 'https://stats.swehockey.se' + path;
            const group = path.match(/\/(\d+)#/)?.[1];
            rosterLink.textContent = `${team} · ${seriesLabel(league, group)}`;
            rosterLink.target = '_blank';
            rosterLink.rel = 'noopener noreferrer';
            item.append(rosterLink);
            list.append(item);
          }
          message.before(list);
        }
        search(selectedSeason, {
          entries: [], teams: new Set(), leagueIds: new Set(),
          playerEntries: player?.entries ?? [], playerStatus
        }, true);
      });
    }
    if (historical) return;
    const entries = row.type === 'players' ? currentPlayer?.entries ?? [] : row.entries;
    if (currentPlayer) details.append(recentPlayerMatches(currentPlayer.name, entries));
    const clubPaths = calendarClubPaths(row, currentPlayer);
    const series = seriesList(entries, rosters, statistics?.forGroup, restored?.series,
      clubPaths.length ? () => discoverCalendarEntries(entries, clubPaths, currentPlayer?.name) : undefined);
    series.open = restored?.sectionOpen === true;
    details.append(series);
  }
  cardSeasonViews.set(details, renderSeason);
  details.addEventListener('toggle', () => {
    if (details.open && details.isConnected) renderSeason();
  });
  if (restored || keepOpen) details.open = true;
}

function favoriteIndex(row) {
  return favorites.findIndex(item => favoriteMatches(item, row));
}

function toggleFavorite(row, section) {
  const existing = favoriteIndex(row);
  const record = {
    name: row.name, type: row.type, district: row.details,
    paths: row.type === 'players' ? row.entries.map(entry => entry.path) : [],
    identity: row.identity,
    indexDigest,
    season: section === 'results' ? Number(season.value) : currentSeason
  };
  const next = existing < 0 ? [...favorites, record] : favorites.filter((_, index) => index !== existing);
  try {
    localStorage.setItem(favoriteKey, JSON.stringify(next));
  } catch {
    view.error('Favoriten kunde inte sparas i webbläsaren.');
    return;
  }
  favorites = next;
  const restoreFocus = section === 'favorites' && document.activeElement?.classList.contains('favorite-toggle');
  renderFavorites();
  view.saved(resultIdentity(row), existing < 0);
  if (restoreFocus) input.focus();
}

async function getArchive(year) {
  if (archivesBySeason.has(year)) return archivesBySeason.get(year);
  const archive = await loadPlayerHistory(year, indexDigest);
  archivesBySeason.set(year, archive);
  return archive;
}

async function updateSeasonIndex() {
  if (!rows) return;
  const year = Number(season.value);
  const request = ++archiveSelection;
  const openCards = new Set([...results.querySelectorAll('.player-details[open]')]
    .map(card => card.dataset.resultIdentity));
  selectedArchive = archivesBySeason.get(year);
  archiveUnavailable = false;
  if (year !== currentSeason && !archivesBySeason.has(year)) {
    render(openCards);
    updateMatches();
    try {
      const archive = await getArchive(year);
      if (request !== archiveSelection) return;
      selectedArchive = archive;
    } catch {
      if (request !== archiveSelection) return;
      archiveUnavailable = true;
      selectedArchive = null;
    }
  }
  render(openCards);
  updateMatches();
}

function render(openCards = new Set()) {
  const query = normalize(input.value);
  if (!query) return view.results([], '');
  if (!rows) {
    return view.results([], failed ? 'Sökregistret kunde inte laddas. Ladda om sidan och försök igen.' : 'Laddar sökregistret…');
  }
  if (query.length < 2) {
    return view.results([], 'Skriv minst två tecken. Du kan söka med eller utan å, ä och ö.');
  }
  const words = query.split(' ');
  const rank = row => row.key === query ? 0 : row.key.startsWith(query) ? 1 : 2;
  const historical = Number(season.value) !== currentSeason;
  const choices = historical
    ? [...rows.filter(row => row.type === 'clubs'), ...(selectedArchive?.people.values() ?? [])] : rows;
  if (historical && selectedArchive === undefined && filter !== 'clubs') {
    return view.results([], 'Laddar säsongens spelartrupper…');
  }
  const matches = choices.filter(row => (filter === 'all' || row.type === filter)
    && [...row.searchKeys].some(key => words.every(word => key.includes(word))))
    .sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name, 'sv'));
  let message = matches.length
    ? `${matches.length.toLocaleString('sv-SE')} träffar · Visar ${Math.min(limit, matches.length)}`
    : 'Inga träffar. Prova ett kortare namn eller välj Alla.';
  if (historical && filter !== 'clubs' && !selectedArchive) {
    message += archiveUnavailable ? ' Säsongens spelartrupper kunde inte hämtas.'
      : ' Historiska spelartrupper saknas för säsongen.';
  }
  const cards = matches.slice(0, limit).map(row => resultCard(row, 'results', openCards.has(resultIdentity(row))));
  view.results(cards, message, matches.length > limit);
}

function updateMatches() {
  const query = normalize(input.value);
  const active = submitted && query.length >= 2;
  let targets;
  const historical = Number(season.value) !== currentSeason;
  if (active && rows && (!historical || selectedArchive !== undefined || filter === 'clubs')) {
    const words = query.split(' ');
    const matches = value => words.every(word => value.includes(word));
    const entries = new Map();
    const teams = new Set();
    const playerEntries = new Map();
    const leagueIds = new Set();
    if (filter !== 'clubs') {
      const seasonPlayers = historical ? [...(selectedArchive?.people.values() ?? [])] : rows;
      const people = seasonPlayers.filter(row => row.type === 'players'
        && words.every(word => row.key.split(' ').some(part => part.startsWith(word))));
      const exact = people.filter(person => person.key === query);
      for (const player of exact.length ? exact : people) {
        for (const entry of player.entries) {
          playerEntries.set(entry.path, entry);
        }
      }
    }
    if (filter !== 'players') {
      for (const entry of matchEntries) {
        const team = normalize(entry.team);
        const leagueMatch = filter === 'all' && matches(normalize(entry.league));
        const teamMatch = matches(team);
        if (!leagueMatch && !teamMatch) continue;
        entries.set(entry.path, entry);
        if (teamMatch) teams.add(team);
        if (leagueMatch) {
          const id = entry.path.match(/\/(\d+)#/)?.[1];
          if (id) leagueIds.add(id);
        }
      }
    }
    const playerStatus = historical && filter !== 'clubs' && !selectedArchive
      ? archiveUnavailable ? 'Säsongens spelartrupper kunde inte hämtas.'
        : 'Historiska spelartrupper saknas för säsongen.' : undefined;
    targets = { entries: [...entries.values()], teams, playerEntries: [...playerEntries.values()], leagueIds, playerStatus };
  }
  matchResults(Number(season.value), targets, active);
}

// A name alone is not a Swehockey identifier. Resolve it locally first and
// only query the public club/roster pages for a single current-season match.
let liveRequest = 0;
async function lookupLive() {
  const request = ++liveRequest;
  view.live('', []);
  const query = normalize(input.value);
  if (!submitted || !rows || Number(season.value) !== currentSeason || query.length < 2) return;

  const matches = rows.filter(row => (filter === 'all' || filter === row.type) && row.key.includes(query));
  const exact = matches.filter(row => row.key === query);
  const candidates = exact.length ? exact : matches;
  if (candidates.length !== 1) return;
  const row = candidates[0];
  const player = row.type === 'players' ? row : undefined;
  const paths = calendarClubPaths(row, player);
  if (!paths.length && !row.entries.length) return;

  view.live('Kontrollerar trupper hos Swehockey…', []);
  try {
    const { entries, rosters, incomplete } = await discoverCalendarEntries(row.entries, paths, player?.name);
    if (request !== liveRequest) return;
    const teams = entries.filter(entry => {
      const roster = rosters?.get(entry.path);
      return roster && (!player || roster.has(player.name.normalize('NFC').toLocaleLowerCase('sv')));
    }).map(({ team, league, path }) => ({ team, league, path }));
    view.live(teams.length
      ? 'Trupper hos Swehockey för ' + row.name + (incomplete ? ' (delvis hämtade)' : '')
      : 'Kunde inte bekräfta aktuella trupper hos Swehockey. Visar registret.', teams);
  } catch {
    if (request === liveRequest) view.live('Swehockey kunde inte nås. Visar registret.', []);
  }
}

function update() {
  void lookupLive();
  updateMatches();
  limit = 30;
  render();
}
export function selectFilter(value) {
  filter = value;
  update();
}
export function search(submit) {
  submitted = submit;
  update();
  if (submit && normalize(input.value).length >= 2) input.blur();
}

export function changeSeason() {
  void lookupLive();
  limit = 30;
  void updateSeasonIndex();
  for (const card of document.querySelectorAll('.player-details[open], #favorite-results .player-details')) {
    cardSeasonViews.get(card)?.();
  }
}
export function showMore() {
  limit += 30;
  render();
}

export function connect(callbacks) {
  view = callbacks;
  restoreSearch();
  void loadIndex();
  return filter;
}

function restoreSearch() {
  if (restoredSearch) {
    input.value = restoredSearch.value;
    if ([...season.options].some(option => option.value === restoredSearch.season)) {
      season.value = restoredSearch.season;
    }
    submitted = restoredSearch.submitted === true;
    selectFilter(restoredSearch.filter);
    history.replaceState({ ...history.state, search: null }, '');
  } else {
    const player = new URLSearchParams(location.search).get('player');
    if (player) {
      input.value = player;
      submitted = true;
      selectFilter('players');
    } else {
      update();
    }
  }
}
const calendarClubs = new Map();

function calendarClubPaths(row, player) {
  if (row.type === 'clubs') return row.clubPaths;
  const paths = new Map();
  for (const { team } of player?.entries ?? []) {
    const key = normalize(team);
    const clubs = calendarClubs.get(key) ?? calendarClubs.get(key.replace(/ [a-z0-9]$/, '')) ?? [];
    for (const club of clubs) paths.set(club.path, club);
  }
  return [...paths.values()];
}

async function loadIndex() {
  try {
    const [{ text: indexText, data: { clubs, players, updated } }] = await Promise.all([
      loadData('index-data.json', { parse: text => ({ text, data: JSON.parse(text) }) }), loadClubLogos()
    ]);
    const digest = await crypto.subtle?.digest('SHA-256', new TextEncoder().encode(indexText));
    if (digest) indexDigest = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    currentPlayers = indexPlayers(players);
    const clubSeries = new Map();
    for (const [name, team, league, position, path, id] of players) {
      const identity = id ?? JSON.stringify([name, team]);
      const entry = { league, team, path };
      if (!rosters.has(path)) rosters.set(path, new Map());
      rosters.get(path).set(identity, { name, position });
      const teamKey = normalize(team);
      if (!clubSeries.has(teamKey)) clubSeries.set(teamKey, new Map());
      clubSeries.get(teamKey).set(path, entry);
    }
    matchEntries = [...clubSeries.values()].flatMap(series => [...series.values()]);
    rows = [
      ...clubs.map(([name, district, path]) => {
        const key = normalize(name);
        const entries = [...(clubSeries.get(key)?.values() ?? [])];
        const clubPaths = path ? [{ name, path }] : [];
        calendarClubs.set(key, [...(calendarClubs.get(key) ?? []), ...clubPaths]);
        return { name, details: district, entries, clubPaths, type: 'clubs', key, searchKeys: [key] };
      }),
      ...currentPlayers.values()
    ];
    document.querySelector('#updated').textContent = `Register hämtat ${updated} · Trupper från serier och klubbsidor på Swehockey`;
  } catch {
    failed = true;
  }
  if (rows) {
    void lookupLive();
    void updateSeasonIndex();
    const archivedFavoriteYears = new Set(favorites.map(favorite => favorite.season)
      .filter(year => Number.isInteger(year) && year !== currentSeason));
    if (archivedFavoriteYears.size) {
      Promise.allSettled([...archivedFavoriteYears].map(getArchive)).then(renderFavorites);
    }
  } else {
    render();
    updateMatches();
  }
  renderFavorites();
}
