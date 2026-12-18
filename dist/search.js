import { preparePlayerCalendars } from './calendar/manager.js';
import { trackLoading } from './loading.js';
import { clubDirectory, loadFavoriteTeams, mountClubPlayers, mountSavedPlayer, rosterFingerprint } from './club-players.js';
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
  history.replaceState({ ...history.state, search: { value: input.value, season: season.value, submitted, views, refresh: true } }, '');
  location.reload();
}
cacheRefresh.addEventListener('click', reloadApp);
document.querySelector('#app-refresh').addEventListener('click', reloadApp);

let rows;
let matchEntries;
let indexDigest;
let currentPlayers;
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
let submitted = false;
const cardSeasonViews = new WeakMap();
const favoriteSeasons = new Map();
let limit = 30;

function favoriteMatches(saved, row) {
  if (saved.roster || row.roster) return saved.roster && row.roster
    && rosterKey(saved.roster) === rosterKey(row.roster);
  if (saved.type !== row.type || saved.name !== row.name) return false;
  if (row.type === 'clubs') return saved.district === row.details;
  return (!!indexDigest && saved.indexDigest === indexDigest && saved.identity != null && saved.identity === row.identity)
    || (Array.isArray(saved.paths) && row.entries.some(entry => saved.paths.includes(entry.path)));
}

function renderFavorites() {
  const open = new Set([...document.querySelectorAll('#favorite-results .player-details[open]')]
    .map(card => card.dataset.resultIdentity));
  const selected = favorites.map(saved => {
    if (saved.roster) {
      const { name, entry, year } = saved.roster;
      return { name, type: 'players', details: entry.team + ' · ' + seasonLabel(year),
        entries: [], roster: saved.roster, identity: rosterKey(saved.roster) };
    }
    const match = rows?.find(row => favoriteMatches(saved, row))
      ?? [...(archivesBySeason.get(saved.season)?.people.values() ?? [])].find(row => favoriteMatches(saved, row));
    return match ?? { name: saved.name, type: saved.type, details: saved.district ?? '',
      identity: saved.identity, entries: [], pendingFavorite: saved };
  });
  view.favorites(selected.map((row, i) => {
    const id = JSON.stringify(favorites[i]);
    return { ...resultCard(row, 'favorites', open.has(id)), id };
  }));
  for (const row of selected) {
    if (row.type !== 'players') continue;
    if (row.roster?.year === currentSeason) {
      void preparePlayerCalendars([row.roster.entry]).catch(() => {});
    } else if (!row.roster && !row.pendingFavorite) {
      void preparePlayerCalendars(row.entries).catch(() => {});
    }
  }
  updateNotificationFavorites(selected.flatMap(row => row.type === 'players'
    ? currentPlayers?.get(row.identity)?.entries ?? [] : row.entries));
}

function resultIdentity(row) {
  return JSON.stringify([row.type, row.name, row.identity ?? row.details]);
}

function resultCard(row, section = 'results', keepOpen = false) {
  return {
    id: resultIdentity(row), name: row.name, details: row.details, club: row.type === 'clubs',
    reloadable: !!row.roster,
    fixedSeason: !!row.roster || !!row.pendingFavorite,
    saved: favoriteIndex(row) >= 0,
    toggle: () => toggleFavorite(row, section),
    mount: (details, seasonSelect) => mountDetails(row, section, keepOpen, details, seasonSelect)
  };
}

function mountDetails(row, section, keepOpen, details, favoriteSeason) {
  const link = details.querySelector('summary');
  const meta = link.querySelector('small');
  const badge = teamBadge(row.name, row.details, row.type === 'clubs');
  link.prepend(badge);
  details.dataset.viewKey = JSON.stringify([section, row.type, row.name, row.details, row.entries[0]?.path]);
  const restored = restoredViews.get(details.dataset.viewKey);
  if (restored) restoredViews.delete(details.dataset.viewKey);
  const listeners = new AbortController();
  if (favoriteSeason) {
    favoriteSeason.replaceChildren();
    fillSeasons(favoriteSeason);
    favoriteSeason.value = String(favoriteSeasons.get(details.dataset.viewKey) ?? season.value);
    favoriteSeason.addEventListener('change', () => {
      favoriteSeasons.set(details.dataset.viewKey, Number(favoriteSeason.value));
      renderSeason();
    }, { signal: listeners.signal });
  }
  let renderedSeason;
  let statisticsPanel;
  let savedPanel;
  function renderSeason(fresh = false) {
    const selectedSeason = row.roster?.year ?? favoriteSeasons.get(details.dataset.viewKey) ?? Number(season.value);
    if (favoriteSeason) favoriteSeason.value = String(selectedSeason);
    if (!details.open || renderedSeason === selectedSeason) return;
    renderedSeason = selectedSeason;
    while (link.nextSibling) link.nextSibling.remove();
    if (row.roster) {
      savedPanel = mountSavedPlayer(row.roster, currentSeason, findFavoriteClub, { fresh });
      details.append(savedPanel);
      return;
    }
    if (row.pendingFavorite) {
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = 'Favoriten är sparad. Detaljer visas när uppgifterna finns tillgängliga.';
      details.append(status);
      return;
    }
    const hasClubCalendar = row.type === 'clubs' && row.clubPaths.length > 0;
    if (hasClubCalendar) {
      details.append(mountClubPlayers(row.clubPaths[0], selectedSeason, currentSeason, rosterFavoriteButton, {
        open: restored?.calendarOpen === true,
        refreshAll: restored?.calendarOpen && restoredSearch.refresh
      }));
    }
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
    if (!historical && !hasClubCalendar) {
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
    if (historical && !hasClubCalendar) {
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
  details.addEventListener('reload-player-data', () => {
    details.open = true;
    if (savedPanel) savedPanel.dispatchEvent(new Event('reload-player-data'));
    else renderSeason(true);
  }, { signal: listeners.signal });
  details.addEventListener('toggle', () => {
    if (details.open && details.isConnected) renderSeason();
  }, { signal: listeners.signal });
  if (restored || keepOpen) details.open = true;
  if (details.open) renderSeason();
  return () => {
    listeners.abort();
    badge.remove();
    while (link.nextSibling) link.nextSibling.remove();
  };
}

const rosterKey = ({ name, entry, year }) => JSON.stringify([name, entry.path, year]);

function rosterFavoriteButton(roster, birth) {
  const row = { name: roster.name, type: 'players', roster, entries: [], identity: rosterKey(roster) };
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'submit';
  button.dataset.rosterFavorite = rosterKey(roster);
  button.addEventListener('click', async () => {
    if (favoriteIndex(row) < 0 && globalThis.crypto?.randomUUID) {
      button.disabled = true;
      try {
        const salt = crypto.randomUUID();
        const proof = await rosterFingerprint(birth, salt);
        if (proof) row.roster = { ...roster, salt, proof };
      } catch {
        // Keep the original trupp when browser cryptography is unavailable.
      } finally {
        button.disabled = false;
      }
    }
    toggleFavorite(row, 'results');
  });
  updateRosterButton(button, favoriteIndex(row) >= 0);
  return button;
}

function updateRosterButton(button, saved) {
  button.setAttribute('aria-pressed', String(saved));
  button.textContent = saved ? 'Ta bort spelarfavorit' : 'Spara spelare som favorit';
}

function favoriteIndex(row) {
  if (row.pendingFavorite) return favorites.indexOf(row.pendingFavorite);
  return favorites.findIndex(item => favoriteMatches(item, row));
}

function toggleFavorite(row, section) {
  const existing = favoriteIndex(row);
  const record = {
    roster: row.roster,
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
  if (row.roster && existing < 0) void loadFavoriteTeams(row.roster, currentSeason, findFavoriteClub);
  if (row.roster) {
    for (const button of document.querySelectorAll('[data-roster-favorite]')) {
      if (button.dataset.rosterFavorite === rosterKey(row.roster)) updateRosterButton(button, existing < 0);
    }
  }
  const restoreFocus = section === 'favorites' && document.activeElement?.classList.contains('favorite-toggle');
  renderFavorites();
  view.saved(resultIdentity(row), existing < 0);
  if (restoreFocus) input.focus();
}

async function getArchive(year) {
  if (archivesBySeason.has(year)) return archivesBySeason.get(year);
  const archive = await trackLoading(loadPlayerHistory(year, indexDigest));
  archivesBySeason.set(year, archive);
  return archive;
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
  const matches = rows.filter(row => row.type === 'clubs' && words.every(word => row.key.includes(word)))
    .sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name, 'sv'));
  const message = matches.length
    ? `${matches.length.toLocaleString('sv-SE')} träffar · Visar ${Math.min(limit, matches.length)}`
    : 'Inga träffar. Prova ett kortare klubbnamn.';
  const cards = matches.slice(0, limit).map(row => resultCard(row, 'results', openCards.has(resultIdentity(row))));
  view.results(cards, message, matches.length > limit);
}

function updateMatches() {
  const query = normalize(input.value);
  const active = submitted && query.length >= 2;
  let targets;
  if (active && rows) {
    const words = query.split(' ');
    const entries = matchEntries.filter(entry => words.every(word => normalize(entry.team).includes(word)));
    targets = { entries, teams: new Set(entries.map(entry => normalize(entry.team))), leagueIds: new Set() };
  }
  matchResults(Number(season.value), targets, active);
}

function update() {
  updateMatches();
  limit = 30;
  render();
}
export function search(submit) {
  submitted = submit;
  update();
  if (submit && normalize(input.value).length >= 2) input.blur();
}

export function changeSeason() {
  limit = 30;
  render(new Set([...results.querySelectorAll('.player-details[open]')].map(card => card.dataset.resultIdentity)));
  updateMatches();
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
  renderFavorites();
  restoreSearch();
  void trackLoading(loadIndex());
}

function restoreSearch() {
  if (restoredSearch) {
    input.value = restoredSearch.value;
    if ([...season.options].some(option => option.value === restoredSearch.season)) {
      season.value = restoredSearch.season;
    }
    submitted = restoredSearch.submitted === true;
    update();
    history.replaceState({ ...history.state, search: null }, '');
  } else {
    update();
  }
}
const calendarClubs = new Map();

async function findFavoriteClub(team) {
  const name = normalize(team).replace(/ [a-z0-9]$/, '');
  const candidates = calendarClubs.get(name)
    ?? (await clubDirectory()).flatMap(([club, , path]) => normalize(club) === name ? [{ name: club, path }] : []);
  return candidates.length === 1 ? candidates[0] : undefined;
}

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
    try {
      rows = (await clubDirectory()).map(([name, district, path]) => {
        const key = normalize(name);
        return { name, details: district, entries: [], clubPaths: [{ name, path }], type: 'clubs', key, searchKeys: [key] };
      });
      matchEntries = [];
    } catch {
      failed = true;
    }
  }
  if (rows) {
    update();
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
