import { trackLoading } from './loading.js';
import { matchLink, matchNotes } from './calendar/manager.js';
import { calendarSettings } from './calendar/settings.js';
import { calendarLink, localStart, matchCalendarNote } from './calendar/parser.js';
import { matchingGame } from './calendar/match-merge.js';
import { categories } from './calendar/categories.js';
import { discoverCalendarEntries, discoverFriendlySeries } from './calendar-refresh.js';
import { loadData } from './data-cache.js';
import { invalidateMatchDetails, livePenaltyOverview, matchDetails, playerInLineup } from './match-details.js';
import { teamBadge } from './club-logos.js';
import { calendarMatches, stockholmTime } from './calendar.js';
import { currentSchedule, formatLivePhase, historicalSeries, readStandings, swehockey } from './swehockey-matches.js';
import { findBroadcast, hockeyTv } from './hockey-tv.js';
import { normalize, playerSearchLink } from './player-search.js';
import { formatMatchPeriod, matchCalendar, matchPhase, isPostponed } from './match-calendar.js';
import { applyLeagueBackground, leagueColor, leagueLabel, renderLeagueLegend } from './league-colors.js';

const schedules = new Map();
const currentSchedules = new Map();
const liveCards = new Map();
let liveTimer;
let updatingLiveCards = false;
const liveRefreshInterval = 60000;
const gameExpansion = new Map();
const expandedActivities = new Set();
const matchKey = ([date, pairing]) => `${date}|${pairing.normalize('NFC').toLocaleLowerCase('sv')}`;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export async function getGames(seriesId) {
  if (!schedules.has(seriesId)) {
    const request = loadData(`matches/${seriesId}.json`).catch(error => {
      schedules.delete(seriesId);
      throw error;
    });
    schedules.set(seriesId, request);
  }
  return schedules.get(seriesId);
}

function getCurrentGames(id) {
  const cached = currentSchedules.get(id);
  if (cached && Date.now() - cached.requestedAt < liveRefreshInterval) return cached.request;
  const today = stockholmTime(new Date()).slice(0, 10);
  const request = currentSchedule(id, today).catch(error => {
    if (currentSchedules.get(id)?.request === request) currentSchedules.delete(id);
    throw error;
  });
  currentSchedules.set(id, { request, requestedAt: Date.now() });
  return request;
}

function latestLiveMatch(game, rows) {
  const [, , , , path, details] = game;
  return rows.find(row => (path && row[4] === path) || (details?.sourceId && row[5]?.sourceId === details.sourceId))
    ?? rows.find(row => !path && matchKey(row) === matchKey(game));
}

function trackLiveCard(row, id, update) {
  liveCards.set(row, { id, update });
  liveTimer ??= setInterval(async () => {
    if (updatingLiveCards) return;
    for (const card of liveCards.keys()) if (!card.isConnected) liveCards.delete(card);
    if (!liveCards.size) {
      clearInterval(liveTimer);
      liveTimer = undefined;
      return;
    }
    if (document.visibilityState !== 'visible') return;
    updatingLiveCards = true;
    try {
      const bySeries = new Map();
      for (const [card, entry] of liveCards) {
        if (!card.getClientRects().length) continue;
        if (!bySeries.has(entry.id)) bySeries.set(entry.id, []);
        bySeries.get(entry.id).push({ card, update: entry.update });
      }
      await Promise.all([...bySeries].map(async ([id, cards]) => {
        const result = await getCurrentGames(id).catch(() => null);
        for (const { card, update } of cards) {
          if (card.isConnected && update(result)) liveCards.delete(card);
        }
      }));
    } finally {
      updatingLiveCards = false;
    }
  }, liveRefreshInterval);
}

function matchIcon(tag, { label, href, imageUrl, symbol }) {
  const control = element(tag, '', 'match-icon');
  control.setAttribute('aria-label', label);
  control.title = label;
  if (tag === 'a') {
    control.target = '_blank';
    control.rel = 'noopener noreferrer';
    if (href) control.href = href;
  } else {
    control.type = 'button';
  }
  if (imageUrl) {
    const image = element('img');
    image.alt = '';
    image.src = imageUrl;
    control.append(image);
  } else if (symbol) {
    const glyph = element('span', symbol);
    glyph.setAttribute('aria-hidden', 'true');
    control.append(glyph);
  }
  return control;
}

function fullscreenButton() {
  const button = matchIcon('button', { label: 'Helskärm' });
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/></svg>';
  return button;
}

function broadcastIcon(card, game, status) {
  const link = matchIcon('a', {
    label: 'Öppna Svensk Hockey TV',
    href: hockeyTv,
    imageUrl: 'https://files.livearenasports.com/files/0357fdfc-5696-4c28-88ce-01f599d0d357.png'
  });
  // A normal HTTPS link lets iOS and Android hand off to the associated app.
  link.removeAttribute('target');
  let started = false;
  card.addEventListener('toggle', async () => {
    if (!card.open || started || !link.isConnected) return;
    started = true;
    status.textContent = 'Söker sändning hos Svensk Hockey TV…';
    try {
      const url = await trackLoading(findBroadcast(game));
      if (!url) {
        status.textContent = 'Ingen direktlänk hittades. Öppna Svensk Hockey TV för att söka där.';
        return;
      }
      link.href = url;
      link.setAttribute('aria-label', 'Se matchen på Svensk Hockey TV');
      link.title = 'Se matchen på Svensk Hockey TV';
      status.textContent = '';
    } catch {
      started = false;
      status.textContent = 'TV-sökningen kunde inte laddas. Öppna matchkortet igen för att försöka på nytt.';
    }
  });
  return link;
}

async function refreshGame(game, seriesId) {
  if (!seriesId) throw new Error('Match has no official series');
  const [date, pairing, , , path, details] = game;
  const { rows, checkedAt } = await currentSchedule(seriesId, stockholmTime(new Date()).slice(0, 10));
  const sameDay = rows.filter(([day, teams]) => day.slice(0, 10) === date.slice(0, 10) && teams === pairing);
  const match = rows.find(row => (path && row[4] === path) || (details?.sourceId && row[5]?.sourceId === details.sourceId))
    ?? rows.find(row => matchKey(row) === matchKey(game)) ?? (sameDay.length === 1 ? sameDay[0] : undefined);
  if (!match) throw new Error('Match missing from schedule');
  return { game: match, checkedAt };
}

const selectedMatchButton = document.querySelector('#selected-match');
const selectedMatchKey = 'hockeykollen.selected-match.v1';
let selectedMatch;
try {
  selectedMatch = JSON.parse(sessionStorage.getItem(selectedMatchKey));
} catch {
  // The selection can still be used while this page is open.
}
if (selectedMatch?.game && isPostponed(selectedMatch.game)) setSelectedMatch(null);
if (selectedMatchButton) selectedMatchButton.hidden = !selectedMatch;
selectedMatchButton?.addEventListener('click', () => {
  if (selectedMatch) openMatchView(selectedMatchButton);
});

function setSelectedMatch(match) {
  if (match?.game && isPostponed(match.game)) match = null;
  selectedMatch = match;
  if (selectedMatchButton) selectedMatchButton.hidden = !match;
  try {
    if (match) sessionStorage.setItem(selectedMatchKey, JSON.stringify(match));
    else sessionStorage.removeItem(selectedMatchKey);
  } catch {
    // The selection can still be used while this page is open.
  }
}

function openMatchView(trigger) {
  const { title, game, note, seriesId, options, external } = selectedMatch;
  const dialog = element('dialog', '', 'match-fullscreen');
  dialog.setAttribute('aria-label', title);
  const content = element('div', '', 'wrap');
  const toolbar = element('div', '', 'match-fullscreen-toolbar');
  const close = element('button', 'Stäng helskärm', 'submit');
  close.type = 'button';
  close.autofocus = true;
  close.addEventListener('click', () => dialog.close());
  const clear = element('button', 'Ta bort vald match', 'match-fullscreen-button');
  clear.type = 'button';
  clear.addEventListener('click', () => {
    setSelectedMatch(null);
    dialog.close();
  });
  toolbar.append(clear, close);
  const games = element('ul', '', 'games');
  const row = external ? upcomingRow({ ...external, fullscreen: true })
    : gameRow(game, note, seriesId, { ...options, fullscreen: true });
  row.querySelector('.match-card').open = true;
  const details = row.querySelector('.match-details');
  if (details) details.open = true;
  games.append(row);
  content.append(toolbar, games);
  dialog.append(content);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (trigger.isConnected && !trigger.hidden) trigger.focus();
    else if (selectedMatchButton && !selectedMatchButton.hidden) selectedMatchButton.focus();
    else document.querySelector('.brand')?.focus();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

function mapLink(location) {
  const link = element('a', '', 'venue-link');
  const pin = element('img');
  pin.src = './maps-pin.svg';
  pin.alt = '';
  link.append(pin, element('span', location));
  link.setAttribute('aria-label', location + ' – visa i Google Maps');
  link.href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(location.trim());
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = location + ' – visa i Google Maps';
  return link;
}

function calendarButton(url) {
  return matchIcon('a', { label: 'Öppna kalenderpost', href: url, symbol: '📅' });
}

const collapsedNotes = new Set();

function matchTime(game, end, allDay) {
  const [date] = game;
  const dateLabel = new Intl.DateTimeFormat('sv-SE', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
  }).format(new Date(date.slice(0, 10) + 'T12:00Z'));
  const clock = date.slice(11, 16);
  const timeLabel = clock && clock !== '00:00' ? clock : 'Tid ej angiven';
  const endLabel = end?.startsWith(date.slice(0, 10)) ? '–' + end.slice(11, 16) : '';
  return dateLabel + ' · ' + (allDay ? 'Heldag' : timeLabel + endLabel);
}

export function gameRow(game, note, seriesId, options = {}) {
  const { eventUrl, calendarVenue, archive = false, leagues = [], sourceLabel,
    fullscreen = false, end, side, calendarOnly, allDay, eventLabel } = options;
  let sources = options.sources ?? [];
  const [date, rawTeams, , venue, path, details] = game;
  const teams = isPostponed(game) ? rawTeams.replace(/\bpostponed\b/gi, '').replace(/\s+/g, ' ').trim() : rawTeams;
  const key = `${seriesId ?? ''}|${matchKey(game)}`;
  const row = element('li', '', 'game-row');
  const labels = [...new Set(leagues)].filter(Boolean).sort((a, b) => a.localeCompare(b, 'sv'));
  applyLeagueBackground(row, labels, 'var(--surface)', 27);
  const card = element('details', '', 'match-card');
  card.open = gameExpansion.get(key) ?? !!details?.live;
  card.addEventListener('toggle', () => {
    if (!fullscreen && card.isConnected) gameExpansion.set(key, card.open);
  });
  const summary = element('summary', '', 'match-summary');


  const time = element('time', matchTime(game, end, allDay));
  time.dateTime = date.replace(' ', 'T');
  time.classList.toggle('match-time-postponed', isPostponed(game));
  const pairing = element('span', '', 'match-teams');
  const [home, away] = teams.split(' - ', 2);
  const homeSide = element('strong', '', 'team-name match-home');
  homeSide.append(element('span', home, 'match-team-label'), teamBadge(home));
  const awaySide = element('strong', '', 'team-name match-away');
  if (away) awaySide.append(teamBadge(away), element('span', away, 'match-team-label'));
  const separator = element('span', '-', 'match-divider');
  separator.setAttribute('aria-hidden', 'true');
  if (away) pairing.append(homeSide, separator, awaySide);

  summary.append(time);
  if (labels.length || sourceLabel) {
    const tags = element('span', '', 'match-series-names');
    for (const label of labels) {
      const tag = element('span', label, 'match-series-name');
      tag.style.setProperty('--league-color', leagueColor(label));
      tags.append(tag);
    }
    if (!labels.length) tags.append(element('span', sourceLabel));
    summary.append(tags);
  }
  summary.append(away ? pairing : element('strong', teams));
  if (eventLabel) summary.append(element('strong', eventLabel));
  const result = element('span', '', 'game-score match-score');
  const liveBadge = element('span', '', 'game-score match-live');
  function renderScore(score, phase) {
    if (score) {
      const parts = score.match(/^(.+?)\s*[-–]\s*(.+)$/);
      if (parts) result.replaceChildren(element('span', parts[1]), element('span', '-'), element('span', parts[2]));
      else result.textContent = score;
      if (!result.parentNode) summary.insertBefore(result, liveBadge.parentNode ? liveBadge : null);
    } else result.remove();
    if (phase) {
      if (liveBadge.textContent !== phase) liveBadge.textContent = phase;
      if (!liveBadge.parentNode) summary.append(liveBadge);
    } else liveBadge.remove();
    summary.setAttribute('aria-label', [teams, date, ...labels, sourceLabel, eventLabel, score, phase].filter(Boolean).join(' · '));
  }
  renderScore(isPostponed(game) ? 'Uppskjuten' : game[2], formatLivePhase(details));

  const body = element('div', '', 'match-card-body');
  const location = venue?.trim() || calendarVenue?.trim();

  const actions = element('div', '', 'match-refresh');
  const swehockeyIcon = `${swehockey}/Content/Images/Icons/apple-touch-icon.png`;
  if (/^\/Game\/Events\/\d+$/.test(path)) {
    actions.append(matchIcon('a', { label: 'Match på Swehockey', href: swehockey + path, imageUrl: swehockeyIcon }));
  } else if (seriesId) {
    actions.append(matchIcon('a', {
      label: 'Spelschema på Swehockey', href: `${swehockey}/ScheduleAndResults/Schedule/${seriesId}`, imageUrl: swehockeyIcon
    }));
  }
  const tvStatus = element('small', '', 'match-tv-status');
  tvStatus.setAttribute('role', 'status');
  const tvLink = !calendarOnly && !isPostponed(game) ? broadcastIcon(card, game, tvStatus) : null;
  if (tvLink) actions.append(tvLink);
  if (location && !isPostponed(game)) actions.append(mapLink(location));
  const calendarSlot = document.createComment('Kalenderpost');
  actions.append(calendarSlot);
  function addCalendarLink(url) {
    if (url) calendarSlot.replaceWith(calendarButton(url));
  }
  if (eventUrl && !eventUrl.includes('/Division/Game/')) addCalendarLink(calendarLink('', eventUrl));
  else if (seriesId) matchLink(game, seriesId).then(url => addCalendarLink(url ?? calendarLink('', eventUrl))).catch(() => {});
  else if (eventUrl) addCalendarLink(calendarLink('', eventUrl));
  const refresh = matchIcon('button', { label: 'Uppdatera match', symbol: '↻' });
  const status = element('small', '', 'match-refresh-status');
  status.setAttribute('role', 'status');
  if (!archive && seriesId) actions.append(refresh);
  if (!fullscreen && !isPostponed(game)) {
    const expand = fullscreenButton();
    expand.addEventListener('click', () => {
      setSelectedMatch({ title: teams, game, note, seriesId, options: { ...options, leagues: labels } });
      openMatchView(expand);
    });
    actions.append(expand);
  }
  if (actions.childElementCount) body.append(actions);
  const seriesLinks = element('div', '', 'match-series-links');
  for (const label of labels) {
    const link = leagueLabel(label, 'match-series-name', labels.length === 1 ? seriesId : undefined);
    if (link.tagName !== 'A') continue;
    link.style.setProperty('--league-color', leagueColor(label));
    seriesLinks.append(link);
  }
  if (seriesLinks.childElementCount) body.append(seriesLinks);
  if (location) body.append(element('small', location, 'mobile-venue'));
  if (!archive) body.append(status);
  body.append(tvStatus);
  if (side) body.append(element('small', side, 'match-league'));
  const credits = element('small');
  const noteStatus = element('small', '', 'match-note-status');
  noteStatus.setAttribute('role', 'status');
  const noteSlot = document.createComment('Samling och anteckningar');
  body.append(credits, noteStatus, noteSlot);
  function renderNote() {
    const providers = [...new Set([...(calendarOnly ? [] : ['Swehockey']), ...sources])];
    credits.textContent = providers.length ? (providers.length > 1 ? 'Källor: ' : 'Källa: ') + providers.join(' och ') : '';
    body.querySelector('.calendar-note')?.remove();
    if (!note) return;
    const annotation = element('details', '', 'calendar-note');
    const noteKey = matchKey(game) + '|' + note;
    annotation.open = !collapsedNotes.has(noteKey);
    annotation.addEventListener('toggle', () => {
      if (!annotation.isConnected) return;
      if (annotation.open) collapsedNotes.delete(noteKey);
      else collapsedNotes.add(noteKey);
    });
    const origin = sources.length ? sources.join(' och ') : 'laget.se';
    annotation.append(element('summary', 'Anteckning från ' + origin), element('p', note));
    noteSlot.before(annotation);
  }
  renderNote();
  if (seriesId && !calendarOnly && !note) {
    let pending = false;
    async function readNotes(force = false) {
      if (pending || !card.open || !card.isConnected) return;
      pending = true;
      noteStatus.textContent = 'Hämtar matchens kalenderuppgifter…';
      const result = await trackLoading(matchNotes(game, seriesId, force)).catch(() => ({ failed: true }));
      pending = false;
      if (!card.isConnected) return;
      noteStatus.replaceChildren();
      addCalendarLink(result.url);
      if (result.note) {
        note = result.note;
        options = { ...options, sources: result.sources, eventUrl: result.url ?? eventUrl };
        sources = result.sources;
        renderNote();
      }
      if (result.disabledTeam && !note) {
        noteStatus.textContent = 'Kalendern för ' + result.disabledTeam + ' är avstängd. Öppna Kalenderinställningar för att aktivera den.';
      } else if (result.failed) {
        const retry = element('button', 'Försök igen');
        retry.type = 'button';
        retry.onclick = () => readNotes(true);
        noteStatus.append(note ? 'Visar sparad anteckning. ' : 'Samlingstid och anteckningar kunde inte hämtas. ', retry);
      }
    }
    card.addEventListener('toggle', () => { if (!note) void readNotes(); });
  }
  if (details?.live) body.append(livePenaltyOverview(path, details.clock));
  if (!calendarOnly) body.append(matchDetails(path));
  card.append(summary, body);
  row.append(card);
  if (archive) return row;
  if (details?.live && seriesId && !calendarOnly) {
    trackLiveCard(row, seriesId, result => {
      const match = result?.liveChecked && latestLiveMatch(game, result.rows);
      if (!match) {
        renderScore(game[2], 'Senast rapporterat: ' + formatLivePhase(game[5]));
        return false;
      }
      if (!match[5]?.live) {
        // A schedule score can be partial. Only a fresh live row supplies a clock.
        renderScore(isPostponed(match) ? 'Uppskjuten' : match[2], '');
        if (isPostponed(match)) {
          time.classList.add('match-time-postponed');
          tvLink?.remove(); tvStatus.textContent = '';
          actions.querySelector('.venue-link')?.remove();
          actions.querySelector('button[aria-label="Helskärm"]')?.remove();
          if (selectedMatch?.game === game) setSelectedMatch(null);
        }
        game[2] = match[2];
        game[5] = match[5];
        return true;
      }
      game[2] = match[2];
      game[5] = match[5];
      renderScore(match[2], formatLivePhase(match[5]));
      return false;
    });
  }
  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    status.textContent = 'Hämtar matchuppgifter…';
    try {
      const updated = await trackLoading(refreshGame(game, seriesId));
      if (!row.isConnected) return;
      const detail = body.querySelector('.match-details');
      const activeTab = detail.querySelector('[aria-pressed="true"]')?.textContent;
      const hadFocus = document.activeElement === refresh;
      invalidateMatchDetails(path);
      if (updated.game[4] !== path) invalidateMatchDetails(updated.game[4]);
      game.splice(0, game.length, ...updated.game);
      if (selectedMatch?.game === game) setSelectedMatch(selectedMatch);
      const replacement = gameRow(game, note, seriesId, options);
      replacement.querySelector('.match-card').open = card.open;
      if (detail.open) {
        const nextDetails = replacement.querySelector('.match-details');
        nextDetails.open = true;
        const tab = [...nextDetails.querySelectorAll('.match-detail-controls button')].find(button => button.textContent === activeTab);
        tab?.click();
      }
      const checked = stockholmTime(new Date(updated.checkedAt ?? Date.now()));
      replacement.querySelector('.match-refresh-status').textContent = `Matchen hämtades ${checked}`;
      row.replaceWith(replacement);
      if (hadFocus) replacement.querySelector('.match-refresh button').focus();
    } catch {
      status.textContent = 'Matchen kunde inte uppdateras. Försök igen.';
    } finally {
      refresh.disabled = false;
    }
  });
  return row;
}

function rosterList(paths, rosters) {
  const details = element('details', '', 'roster');
  details.append(element('summary', 'Visa trupp'));
  details.addEventListener('toggle', () => {
    if (!details.open || details.childElementCount > 1) return;
    for (const [path, team] of paths) {
      const players = [...(rosters.get(path)?.values() ?? [])]
        .sort((a, b) => a.name.localeCompare(b.name, 'sv'));
      const list = element('ul', '', 'roster-list');
      for (const { name, position } of players) {
        const row = element('li');
        row.append(playerSearchLink(name));
        if (position) row.append(element('span', position));
        list.append(row);
      }
      details.append(element('h5', team), list);
    }
  });
  return details;
}

function matchList() {
  const list = element('ul', '', 'games');
  const navigation = element('div', '', 'match-pagination');
  navigation.hidden = true;
  const previous = element('button', 'Föregående');
  const next = element('button', 'Nästa');
  const pageNumber = element('span');
  pageNumber.setAttribute('aria-live', 'polite');
  previous.type = next.type = 'button';
  navigation.append(previous, pageNumber, next);

  const pageSize = 3;
  let rows = [];
  let page = 0;
  let renderRow;
  function render() {
    const total = Math.ceil(rows.length / pageSize);
    list.replaceChildren(...rows.slice(page * pageSize, (page + 1) * pageSize).map(renderRow));
    navigation.hidden = total <= 1;
    pageNumber.textContent = total ? `Sida ${page + 1} av ${total}` : '';
    previous.disabled = page === 0;
    next.disabled = page + 1 >= total;
  }
  previous.addEventListener('click', () => {
    page--;
    render();
    if (previous.disabled) next.focus();
  });
  next.addEventListener('click', () => {
    page++;
    render();
    if (next.disabled) previous.focus();
  });
  return {
    list, navigation,
    setRows(items, rowRenderer, initialIndex = 0) {
      rows = items;
      renderRow = rowRenderer;
      page = Math.floor(Math.max(0, initialIndex) / pageSize);
      render();
    },
    updateRenderer(rowRenderer) {
      renderRow = rowRenderer;
      render();
    }
  };
}

export function seriesLabel(label, id) {
  // Swehockey's roster heading omits DM for this group, while its competition title includes it.
  if (id === '22372' && !/\bDM\b/i.test(label ?? '')) label = 'U16P DM Grundserie 3';
  return id ? (label ? `${label} (ID ${id})` : `Serie-ID ${id}`) : label;
}

export function seasonStart(date) {
  const [year, month] = date.split('-').map(Number);
  return month >= 7 ? year : year - 1;
}

export function seasonLabel(start, separator = '/') {
  return `${start}${separator}${String(Number(start) + 1).slice(-2)}`;
}

async function collectSchedules(items, isCurrent, load, failed) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(items.length, 6) }, async () => {
    while (next < items.length && isCurrent()) {
      const item = items[next++];
      try {
        results.push(...await load(item));
      } catch {
        failed();
      }
    }
  }));
  return results;
}

function matchTeamFilter() {
  const filterLabel = element('label', 'Filtrera händelser', 'match-team-filter');
  const teamFilter = element('input');
  teamFilter.type = 'search';
  teamFilter.autocomplete = 'off';
  filterLabel.append(teamFilter);
  return { filterLabel, teamFilter };
}

function matchesTeamFilter(names, words) {
  return names.some(team => {
    const name = normalize(team);
    return words.every(word => name.includes(word));
  });
}

export function setupMatchResults(panel, { showCalendar = false, showPlayerNote = true } = {}) {
  const status = panel.querySelector('[role="status"]');
  const heading = element('h3');
  const teamsNote = element('p', 'Spelarträffar visar matcher för bekräftade lag och grupper i säsongens trupper.');
  const games = matchList();
  let allMatches = [];
  let selectedPeriod = '';
  let focusCurrentMatch = false;
  let renderRow;
  const { filterLabel, teamFilter } = matchTeamFilter();
  filterLabel.hidden = true;
  const filterStatus = element('p');
  filterStatus.setAttribute('role', 'status');

  function showFilteredMatches() {
    const words = normalize(teamFilter.value).split(' ').filter(Boolean);
    const visible = allMatches.filter(({ game }) => {
      if (selectedPeriod && !game[0].startsWith(selectedPeriod)) return false;
      return !words.length || matchesTeamFilter(game[1].split(' - ', 2), words);
    });
    filterStatus.textContent = selectedPeriod || words.length
      ? [formatMatchPeriod(selectedPeriod), visible.length ? `${visible.length} matcher` : 'Inga matcher hittades.'].filter(Boolean).join(' · ')
      : '';
    let firstMatch = 0;
    if (focusCurrentMatch) {
      const now = stockholmTime(new Date());
      const live = visible.findIndex(({ game }) => game[5]?.live);
      firstMatch = live >= 0 ? live : visible.findIndex(({ game }) => matchPhase(game, now) === 'upcoming');
    }
    games.setRows(visible, renderRow, firstMatch);
  }
  teamFilter.addEventListener('input', showFilteredMatches);
  const calendar = showCalendar ? matchCalendar({ onPick: period => {
    selectedPeriod = period === selectedPeriod ? '' : period;
    calendar.select(selectedPeriod);
    showFilteredMatches();
  } }) : null;
  panel.append(heading, teamsNote);
  if (calendar) panel.append(calendar.panel);
  panel.append(filterLabel, filterStatus, games.list, games.navigation);
  let selection = 0;

  return function search(season, targets, active) {
    const request = doSearch(season, targets, active);
    return active && targets ? trackLoading(request) : request;
  };

  async function doSearch(season, targets, active) {
    const current = ++selection;
    const isCurrent = () => current === selection && panel.isConnected;
    panel.hidden = !active;
    games.setRows([], gameRow);
    allMatches = [];
    filterLabel.hidden = true;
    filterStatus.textContent = '';
    if (!active) {
      teamFilter.value = '';
      return;
    }
    if (calendar) {
      selectedPeriod = '';
      calendar.select('');
      calendar.setRows([]);
      calendar.panel.hidden = true;
    }
    heading.hidden = true;
    teamsNote.hidden = true;
    if (!targets) {
      status.textContent = 'Laddar sökregistret…';
      return;
    }

    const { entries, teams, leagueIds, playerEntries = [], playerStatus, fresh = false } = targets;
    const playerGroups = seriesForEntries(playerEntries);
    const playerGroupTeams = new Map([...playerGroups].map(([id, { teams }]) =>
      [id, new Set([...teams].map(normalize))]));
    const ids = [...seriesForEntries(entries)].map(([id, { league }]) => [id, league]);
    const today = stockholmTime(new Date()).slice(0, 10);
    const historical = season !== seasonStart(today);
    focusCurrentMatch = !historical;
    let incomplete = false;
    const markFailure = () => { incomplete = true; };
    status.textContent = 'Hämtar spelscheman från Swehockey…';

    const schedules = historical
      ? await collectSchedules(ids, isCurrent, async ([id]) =>
        (await historicalSeries(id, seasonLabel(season, '-'))).map(([group, label]) =>
          [group, label, leagueIds.has(id)]), markFailure)
      : ids.map(([id, label]) => [id, label, leagueIds.has(id)]);
    if (!isCurrent()) return;
    const groups = new Map([...playerGroups].map(([id, { league }]) => [id, [id, league, false]]));
    for (const [id, label, wholeSeries] of schedules) {
      const previous = groups.get(id);
      groups.set(id, [id, label || previous?.[1], wholeSeries || previous?.[2]]);
    }

    const rows = await collectSchedules([...groups.values()], isCurrent, async ([id, label, wholeSeries]) => {
      if (fresh) currentSchedules.delete(id);
      const snapshot = historical || fresh ? null : await getGames(id).catch(() => null);
      const schedule = !snapshot || snapshot.some(([date]) => date.startsWith(today))
        ? await getCurrentGames(id).then(result => result.rows).catch(error => {
          if (!snapshot) throw error;
          markFailure();
          return snapshot;
        }) : snapshot;
      const confirmedTeams = playerGroupTeams.get(id);
      return schedule.filter(([date, pairing]) => seasonStart(date) === season && (wholeSeries
        || pairing.split(' - ', 2).some(team => {
          const key = normalize(team);
          return teams.has(key) || confirmedTeams?.has(key);
        })))
        .map(game => ({ game, id, label }));
    }, markFailure);
    if (!isCurrent()) return;

    const unique = new Map();
    for (const row of rows) {
      const key = row.game[4] || matchKey(row.game);
      const previous = unique.get(key);
      const leagues = previous?.leagues ?? new Set();
      leagues.add(seriesLabel(row.label, row.id));
      if (!previous || row.game[5]?.live) unique.set(key, { ...row, leagues });
    }
    const matches = [...unique.values()].sort((a, b) =>
      a.game[0].localeCompare(b.game[0]) || a.game[1].localeCompare(b.game[1], 'sv'));
    status.textContent = [
      matches.length ? `${matches.length} matcher` : 'Inga matcher hittades för säsongen.',
      playerStatus,
      incomplete && 'Vissa spelscheman kunde inte hämtas.'
    ].filter(Boolean).join(' ');
    if (!matches.length) return;

    heading.textContent = `Säsong ${seasonLabel(season)}`;
    heading.hidden = false;
    teamsNote.hidden = !showPlayerNote || !playerGroups.size;
    renderRow = ({ game, id, leagues }) => gameRow(game, '', id, { archive: historical, leagues });
    allMatches = matches;
    if (calendar) {
      const leagues = new Map(matches.map(match => [match.game, match.leagues]));
      calendar.setRows(matches.map(({ game }) => game), {
        resetMonth: true, seriesForGame: game => leagues.get(game)
      });
      calendar.panel.hidden = false;
    }
    filterLabel.hidden = false;
    showFilteredMatches();
  };
}

export function seriesList(entries, rosters, groupStatistics, restoredSeries, discover) {
  const section = element('details', '', 'series-panel series-list-panel');
  const list = element('ul', '', 'series-list');
  const output = element('section', '', 'match-panel');
  output.hidden = true;
  const title = element('h4');
  const seriesSource = element('p');
  const status = element('p');
  status.setAttribute('role', 'status');
  const games = matchList();
  const calendarDetails = element('details', '', 'standings-panel series-calendar');
  const clearDay = element('button', 'Visa hela spelschemat');
  clearDay.type = 'button';
  clearDay.hidden = true;
  const periodStatus = element('p');
  periodStatus.setAttribute('role', 'status');
  let choosePeriod;
  const calendar = matchCalendar({ onPick: period => choosePeriod?.(period) });
  calendarDetails.append(element('summary', 'Visa säsongskalender'), calendar.panel, clearDay, periodStatus);
  clearDay.addEventListener('click', () => choosePeriod?.(''));
  const table = element('details', '', 'standings-panel');
  table.append(element('summary', 'Visa tabell'));
  output.append(title, seriesSource, table, status, calendarDetails, games.list, games.navigation);
  let renderStandings;
  let statistics;
  table.addEventListener('toggle', () => {
    if (table.open) renderStandings?.();
  });
  let selected;
  let selection = 0;

  const rendered = new Map();
  function addEntries(entries) {
    const leagues = new Map();
    for (const entry of entries) {
      const id = entry.path.match(/\/(\d+)#/)?.[1];
      if (!id) continue;
      if (!leagues.has(id)) leagues.set(id, { label: entry.league, teams: new Map() });
      leagues.get(id).teams.set(entry.path, entry.team);
    }
    for (const [id, { label, teams }] of leagues) {
      if (rendered.has(id)) {
        if (/\bDM\b/i.test(label)) rendered.get(id)(label);
        continue;
      }
      const item = element('li', '', 'series-row');
      let name = seriesLabel(label, id);
      const button = element('button', '', 'series-button');
      button.type = 'button';
      button.dataset.seriesId = id;
      button.setAttribute('aria-expanded', 'false');
      const seriesName = element('strong', name);
      button.append(seriesName, element('small', [...new Set(teams.values())].join(' · ')));
      rendered.set(id, updated => {
        name = seriesLabel(updated, id);
        seriesName.textContent = name;
        if (selected === button) title.textContent = `Matcher · ${name}`;
      });
      item.append(button, rosterList(teams, rosters));
      list.append(item);

      button.addEventListener('click', async () => {
        const request = ++selection;
        if (selected === button) {
          button.setAttribute('aria-expanded', 'false');
          selected = undefined;
          output.hidden = true;
          return;
        }
        selected?.setAttribute('aria-expanded', 'false');
        selected = button;
        button.setAttribute('aria-expanded', 'true');
        title.textContent = `Matcher · ${name}`;
        seriesSource.replaceChildren(leagueLabel('Serieöversikt på Swehockey', '', id));
        table.open = false;
        table.querySelector('.standings-content')?.remove();
        renderStandings = async () => {
          if (table.querySelector('.standings-content')) return;
          const content = element('div', '', 'standings-content');
          const message = element('p', 'Laddar tabellen…');
          message.setAttribute('role', 'status');
          content.append(message);
          table.append(content);
          try {
            let groups = await trackLoading(loadData(`standings/${id}.json`)).catch(() => []);
            for (const view of ['Standings', 'Overview']) {
              if (groups.length) break;
              groups = await trackLoading(loadData(`${swehockey}/ScheduleAndResults/${view}/${id}`, {
                parse: markup => readStandings(new DOMParser().parseFromString(markup, 'text/html')),
                request: { credentials: 'omit', referrerPolicy: 'no-referrer' }
              })).catch(error => {
                if (view === 'Overview') throw error;
                return [];
              });
            }
            if (!groups.length) {
              message.textContent = 'Swehockey har ingen tabell för den här serien eller gruppen.';
              return;
            }
            content.replaceChildren(...groups.map(standingsTable));
          } catch {
            message.textContent = 'Tabellen kunde inte laddas.';
          }
        };
        status.textContent = 'Laddar matcher…';
        calendarDetails.open = false;
        periodStatus.textContent = '';
        clearDay.hidden = true;
        calendar.select('');
        calendar.setRows([]);
        games.setRows([], gameRow);
        statistics?.remove();
        statistics = groupStatistics?.(id);
        if (statistics) table.after(statistics);
        item.append(output);
        output.hidden = false;
        let calendarEntries = new Map();
        let rows;
        let selectedPeriod = '';
        const renderRow = game => {
          const entry = calendarEntries.get(matchKey(game));
          return gameRow(game, entry?.note, id, {
            sources: entry ? [entry.provider === 'laget-se' ? 'laget.se' : entry.provider === 'file' ? 'ICS-fil' : 'Lagets kalender'] : [], eventUrl: entry?.eventUrl, calendarVenue: entry?.game[3], leagues: [name]
          });
        };
        function renderGames() {
          const ordered = [...(rows ?? [])]
            .filter(game => !selectedPeriod || game[0].startsWith(selectedPeriod))
            .sort((a, b) => a[0].localeCompare(b[0]));
          games.setRows(ordered, renderRow);
          periodStatus.textContent = selectedPeriod ? `${formatMatchPeriod(selectedPeriod)} · ${ordered.length} matcher` : '';
        }
        choosePeriod = period => {
          selectedPeriod = period === selectedPeriod ? '' : period;
          clearDay.hidden = !selectedPeriod;
          calendar.select(selectedPeriod);
          renderGames();
        };
        calendarDetails.ontoggle = () => {
          if (!calendarDetails.open && selectedPeriod) choosePeriod('');
        };
        function show(data, checkedAt) {
          if (request !== selection) return;
          const firstLoad = !rows;
          rows = data;
          calendar.setRows(rows, { resetMonth: firstLoad, seriesForGame: () => [name] });
          renderGames();
          const count = rows.length ? `${rows.length} matcher i serien` : 'Inga matcher finns i indexet för den här serien.';
          status.textContent = checkedAt ? `${count} · Hämtat från Swehockey ${stockholmTime(new Date(checkedAt))}` : count;
        }
        const fresh = trackLoading(getCurrentGames(id));
        trackLoading(getGames(id)).then(cached => {
          if (!rows) show(cached);
        }).catch(() => {});
        fresh.then(({ rows: current, checkedAt }) => show(current, checkedAt)).catch(() => {
          if (request !== selection) return;
          trackLoading(getGames(id)).then(cached => {
            if (request !== selection) return;
            if (!rows) show(cached);
            status.textContent += ' · Sparat spelschema visas.';
          }).catch(() => {
            if (request === selection) status.textContent = 'Matchlistan kunde inte laddas. Välj serien igen.';
          });
        });
        trackLoading(calendarMatches([...teams].map(([path, team]) => ({ path, team, league: name })))).then(calendar => {
          if (request !== selection) return;
          calendarEntries = new Map(calendar.map(entry => [matchKey(entry.game), entry]));
          if (rows) games.updateRenderer(renderRow);
        }).catch(() => {});
      });
    }
  }
  section.append(element('summary', 'Serier', 'series-heading'));
  const discoveryStatus = element('p', 'Inga trupper finns i indexet.');
  discoveryStatus.setAttribute('role', 'status');
  section.append(list, discoveryStatus);
  addEntries(entries);
  if (rendered.size) discoveryStatus.textContent = '';
  if (discover) section.addEventListener('toggle', async () => {
    if (!section.open || section.dataset.checked) return;
    section.dataset.checked = 'true';
    discoveryStatus.textContent = 'Kontrollerar gruppspel och serier…';
    try {
      const result = await trackLoading(discover());
      for (const [path, players] of result.rosters ?? []) {
        if (!rosters.has(path)) rosters.set(path, players);
      }
      addEntries(result.entries);
      discoveryStatus.textContent = result.incomplete
        ? 'Vissa gruppspel eller serier kunde inte kontrolleras.'
        : rendered.size ? '' : 'Inga serier eller gruppspel kunde bekräftas.';
      if (result.incomplete) delete section.dataset.checked;
    } catch {
      discoveryStatus.textContent = 'Gruppspel kunde inte kontrolleras. Öppna Serier igen för ett nytt försök.';
      delete section.dataset.checked;
    }
  });
  if (restoredSeries) list.querySelector(`[data-series-id="${restoredSeries}"]`)?.click();
  return section;
}

function standingsTable({ title, headers, rows }) {
  const wrapper = element('div', '', 'standings-scroll');
  wrapper.tabIndex = 0;
  const table = element('table');
  const labels = { RK: 'Plats', Team: 'Lag', GP: 'M', TP: 'Poäng', W: 'V', T: 'O', L: 'F', GD: 'MS', 'GF:GA (GD)': 'Mål (MS)' };
  table.createCaption().textContent = title.replace(/^(?:Group )?Standings/, 'Tabell');
  const header = table.createTHead().insertRow();
  for (const label of headers) {
    const cell = element('th', labels[label] ?? label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    values.forEach((value, index) => {
      const cell = row.insertCell();
      if (headers[index] !== 'Team') {
        cell.textContent = value;
        return;
      }
      const team = element('span', '', 'team-name');
      team.append(teamBadge(value), element('span', value));
      cell.append(team);
    });
  }
  wrapper.append(table);
  return wrapper;
}

function upcomingRow(entry) {
  const { game, id, leagues, side, sources, end, notes, activity, team, fullscreen } = entry;
  if (activity?.type === 'match') {
    const title = activity.pairing?.join(' - ') || activity.title;
    const label = [team.name, categories.match, activity.status === 'cancelled' && 'Inställd'].filter(Boolean).join(' · ');
    return gameRow([game[0], title, ...game.slice(2)], matchCalendarNote(activity.description, activity.gatheringTime), id, {
      calendarOnly: true, archive: true, fullscreen, end, allDay: activity.allDay, eventUrl: activity.eventUrl,
      sourceLabel: label, sources: [...sources]
    });
  }
  if (activity) {
    const row = element('li', '', 'game-row external-activity');
    const card = element('details', '', 'match-card');
    const summary = element('summary', '', 'match-summary');
    const key = JSON.stringify([team.id, activity.id]);
    card.open = expandedActivities.has(key);
    card.addEventListener('toggle', () => {
      if (fullscreen || !card.isConnected) return;
      if (card.open) expandedActivities.add(key);
      else expandedActivities.delete(key);
    });
    const body = element('div', '', 'match-card-body');
    const date = game[0];
    const label = activity.allDay ? date + ' · Heldag' : date +
      (end?.startsWith(date.slice(0, 10)) ? '–' + end.slice(11) : '');
    summary.append(element('time', label), element('strong', activity.title),
      element('small', [team.name, categories[activity.type], activity.status === 'cancelled' && 'Inställd']
        .filter(Boolean).join(' · ')));
    const actions = element('div', '', 'match-refresh');
    if (activity.location?.trim()) actions.append(mapLink(activity.location));
    if (activity.eventUrl) actions.append(calendarButton(activity.eventUrl));
    if (activity.description) body.append(element('p', activity.description, 'calendar-note'));
    if (actions.childElementCount) body.append(actions);
    body.append(element('small', 'Källa: ' + [...sources].join(', ')));
    card.append(summary, body);
    row.append(card);
    return row;
  }
  const note = notes && [...notes].join('\n');
  return gameRow(game, note, id, {
    eventUrl: entry.eventUrl, calendarVenue: entry.calendarVenue, leagues, side, end,
    sources: [...(sources ?? [])], sourceLabel: leagues.size ? undefined : 'Lagets kalender'
  });
}

function seriesForEntries(entries) {
  const series = new Map();
  for (const { league, team, path } of entries) {
    const id = path.match(/\/(\d+)#/)?.[1];
    if (!id) continue;
    if (!series.has(id)) series.set(id, { league, teams: new Set() });
    series.get(id).teams.add(team);
  }
  return series;
}

function attachCalendarEvent(official, { event, team, provider }) {
  const match = matchingGame(event, localStart(event.start), team, official);
  if (!match) return false;
  match.eventUrl ??= calendarLink(event.description ?? '', event.eventUrl);
  if (!match.calendarVenue) match.calendarVenue = event.location;
  match.sources ??= new Set();
  match.sources.add(provider);
  const note = event.status === 'cancelled' ? provider + ' har markerat aktiviteten som inställd.'
    : matchCalendarNote(event.description, event.gatheringTime);
  if (note) {
    match.notes ??= new Set();
    match.notes.add(note);
  }
  return true;
}

export function teamMatchCalendar(entries, { livePanel, player, playerName, clubPaths, refreshAll, season, discoverOnRefresh = true }) {
  const panel = element('details', '', 'series-panel upcoming-panel');
  const title = element('summary', player ? 'Kalender för spelarens lag' : 'Matchkalender', 'series-heading');
  const status = element('p', 'Laddar matcher…');
  status.setAttribute('role', 'status');
  const refresh = element('button', '', 'calendar-refresh');
  refresh.type = 'button';
  refresh.title = 'Uppdatera kalendern';
  refresh.setAttribute('aria-label', refresh.title);
  const refreshIcon = element('span', '↻');
  refreshIcon.setAttribute('aria-hidden', 'true');
  refresh.append(refreshIcon);
  title.append(refresh);
  const progress = element('div', '', 'calendar-refresh-progress');
  progress.setAttribute('role', 'status');
  const games = matchList();
  let selectedPeriod = '';
  const { filterLabel, teamFilter } = matchTeamFilter();
  teamFilter.addEventListener('input', show);
  const clearDay = element('button', 'Visa pågående och kommande händelser', 'calendar-clear');
  clearDay.type = 'button';
  clearDay.hidden = true;
  const calendar = matchCalendar({ onPick: period => selectPeriod(period === selectedPeriod ? '' : period) });
  let activities = [];
  let activeTypes = new Set(Object.keys(categories));
  const settings = calendarSettings(entries, (items, types) => {
    activities = items;
    updateLive?.(items);
    activeTypes = types;
    show();
  }, !!player);
  if (player) void settings.prepare().catch(() => {});
  const updateLive = livePanel && livePlayerMatches(livePanel, entries, () => settings.refresh(refreshAll));
  panel.append(title, progress, settings.panel, calendar.panel, filterLabel, clearDay, status, games.list, games.navigation);

  function selectPeriod(period) {
    selectedPeriod = period;
    clearDay.hidden = !period;
    calendar.select(period);
    show();
  }
  clearDay.addEventListener('click', () => {
    calendar.panel.querySelector('[aria-pressed="true"]')?.focus();
    selectPeriod('');
  });

  const series = seriesForEntries(entries);
  let now = stockholmTime(new Date());
  let discoveryIncomplete = false;
  const isUpcoming = date => date.length === 10 || date.endsWith(' 00:00')
    ? date.slice(0, 10) >= now.slice(0, 10)
    : date >= now;
  const loaded = new Map();
  const failed = new Set();
  function show() {
    const merged = new Map();
    let checkedAt = '';
    for (const [id, { rows, checkedAt: fetchedAt }] of loaded) {
      const { league, teams } = series.get(id);
      if (fetchedAt > checkedAt) checkedAt = fetchedAt;
      for (const game of rows) {
        const [date, pairing, score, , , details] = game;
        if (season !== undefined && seasonStart(date) !== season) continue;
        const [home, away] = pairing.split(' - ', 2);
        if (!teams.has(home) && !teams.has(away)) continue;
        const key = matchKey(game);
        const previous = merged.get(key)?.game;
        if (!previous || details?.live || (score && !previous[2] && !previous[5]?.live)) {
          merged.set(key, { game, id, leagues: merged.get(key)?.leagues ?? new Set(), side: teams.has(home) ? 'Hemma' : 'Borta' });
        }
        merged.get(key).leagues.add(seriesLabel(league, id));
      }
    }
    const official = [...merged.values()];
    const activityRows = new Map();
    for (const { event, team, provider } of activities) {
      if (!activeTypes.has(event.type)) continue;
      const date = localStart(event.start);
      if (attachCalendarEvent(official, { event, team, provider })) continue;
      const signature = JSON.stringify([team.id, event.start, event.title, event.location, event.status, event.type]);
      if (!activityRows.has(signature)) activityRows.set(signature, {
        game: [date, event.title, '', event.location, '', { activity: event.type !== 'match', cancelled: event.status === 'cancelled' }],
        end: event.end && localStart(event.end), activity: event, team, leagues: new Set(), sources: new Set()
      });
      activityRows.get(signature).sources.add(provider);
    }
    const allMatches = [...(activeTypes.has('match') ? official : []), ...activityRows.values()];
    const leagues = new Map(allMatches.map(match => [match.game, match.leagues]));
    calendar.setRows(allMatches.map(({ game }) => game), { seriesForGame: game => leagues.get(game) });
    const words = normalize(teamFilter.value).split(' ').filter(Boolean);
    const matches = allMatches.filter(({ game: [date, pairing, score, , , details], activity, team }) => {
      if (selectedPeriod && !date.startsWith(selectedPeriod)) return false;
      if (words.length) {
        if (!activity) return matchesTeamFilter(pairing.split(' - ', 2), words);
        if (activity.type !== 'match') return false;
        return matchesTeamFilter(activity.pairing ?? [team.clubName, activity.opponent ?? activity.title], words);
      }
      return selectedPeriod || details?.live || (!score && isUpcoming(date));
    })
      .sort((a, b) => Number(!!b.game[5]?.live) - Number(!!a.game[5]?.live) || a.game[0].localeCompare(b.game[0]));
    const count = words.length
      ? [selectedPeriod && formatMatchPeriod(selectedPeriod), matches.length ? `${matches.length} matcher` : 'Inga matcher hittades.'].filter(Boolean).join(' · ')
      : selectedPeriod ? `${formatMatchPeriod(selectedPeriod)} · ${matches.length} händelser`
      : matches.length ? `${matches.length} pågående eller kommande händelser`
        : allMatches.length ? 'Inga pågående eller kommande händelser hittades.'
          : 'Inga händelser hittades för kalendern.';
    status.textContent = [count, discoveryIncomplete && 'Alla serier eller trupper kunde inte kontrolleras.', failed.size && 'Vissa serier kunde inte laddas.',
      checkedAt && `Swehockey hämtat ${stockholmTime(new Date(checkedAt))}`]
      .filter(Boolean).join(' ');
    games.setRows(matches, upcomingRow);
  }

  refresh.addEventListener('click', async event => {
    event.preventDefault();
    if (refresh.getAttribute('aria-disabled') === 'true') return;
    panel.open = true;
    refresh.setAttribute('aria-disabled', 'true');
    progress.textContent = 'Söker efter nya serier, trupper och matcher…';
    now = stockholmTime(new Date());
    try {
      await loadInitial();
      const updateFeed = trackLoading(settings.refresh(true));
      const discovery = discoverOnRefresh
        ? await trackLoading(discoverCalendarEntries(entries, clubPaths, playerName)) : { entries, incomplete: false };
      discoveryIncomplete = discovery.incomplete;
      for (const [id, group] of seriesForEntries(discovery.entries)) {
        const previous = series.get(id);
        if (previous) for (const team of previous.teams) group.teams.add(team);
        series.set(id, group);
      }
      const ids = [...series.keys()];
      for (let offset = 0; offset < ids.length; offset += 6) {
        await Promise.all(ids.slice(offset, offset + 6).map(async id => {
          try {
            currentSchedules.delete(id);
            const result = await trackLoading(getCurrentGames(id));
            loaded.set(id, result);
            if (result.liveChecked) failed.delete(id);
            else failed.add(id);
          } catch {
            failed.add(id);
          }
        }));
      }
      await updateFeed;
    } catch {
      discoveryIncomplete = true;
    } finally {
      refresh.removeAttribute('aria-disabled');
      progress.textContent = '';
      show();
    }
  });

  let initialLoad;
  function loadInitial() {
    if (initialLoad) return initialLoad;
    const calendarFeed = settings.refresh(refreshAll);
    const initial = Promise.all([...series].map(async ([id]) => {
      try {
        loaded.set(id, { rows: await getGames(id) });
      } catch {
        failed.add(id);
      }
    }));
    initialLoad = Promise.all([initial, calendarFeed]).then(async () => {
      show();
      const relevant = [...series.keys()].filter(id => refreshAll || failed.has(id)
        || loaded.get(id)?.rows.some(([date]) => date.startsWith(now.slice(0, 10))));
      await Promise.allSettled(relevant.map(async id => {
        loaded.set(id, await getCurrentGames(id));
        failed.delete(id);
      }));
      if (relevant.length) show();
    });
    return initialLoad;
  }
  let refreshTimer;
  panel.addEventListener('toggle', () => {
    clearInterval(refreshTimer);
    if (!panel.open) return;
    if (initialLoad) void trackLoading(settings.refresh());
    else void trackLoading(loadInitial());
    refreshTimer = setInterval(() => {
      if (!panel.isConnected || !panel.open) clearInterval(refreshTimer);
      else if (document.visibilityState === 'visible') void settings.refresh();
    }, 30 * 60 * 1000);
  });
  return panel;
}

function livePlayerMatches(panel, entries, loadCalendar) {
  panel.className = 'series-panel';
  panel.hidden = true;
  const games = matchList();
  panel.append(element('h4', 'Pågående matcher för spelarens lag', 'series-heading'), games.list, games.navigation);
  const today = stockholmTime(new Date()).slice(0, 10);
  let live = [];
  let previous;
  function update(items) {
    if (!live.length) return;
    const matches = live.map(match => ({ ...match }));
    for (const item of items) {
      if (item.event.type === 'match') attachCalendarEvent(matches, item);
    }
    const signature = JSON.stringify(matches.map(({ eventUrl, calendarVenue, notes, sources }) =>
      [eventUrl, calendarVenue, [...(notes ?? [])], [...(sources ?? [])]]));
    if (signature === previous) return;
    previous = signature;
    games.setRows(matches, upcomingRow);
  }
  void Promise.allSettled([...seriesForEntries(entries)].map(async ([id, { teams, league }]) => {
    const { rows } = await getCurrentGames(id);
    return rows.filter(([date, pairing, , , , details]) => date.startsWith(today) && details?.live
      && pairing.split(' - ', 2).some(team => teams.has(team)))
      .map(game => ({ game, id, league: seriesLabel(league, id),
        side: teams.has(game[1].split(' - ')[0]) ? 'Hemma' : 'Borta' }));
  })).then(results => {
    const matches = new Map();
    for (const result of results) {
      if (result.status !== 'fulfilled') continue;
      for (const { game, id, league, side } of result.value) {
        const key = game[4] || matchKey(game);
        if (!matches.has(key)) matches.set(key, { game, id, side, leagues: new Set() });
        matches.get(key).leagues.add(league);
      }
    }
    live = [...matches.values()];
    if (!live.length || !panel.isConnected) return;
    update([]);
    panel.hidden = false;
    void loadCalendar();
  });
  return update;
}

export function recentPlayerMatches(name, entries, { season, includeFriendlies = true } = {}) {
  const panel = element('details', '', 'series-panel recent-panel');
  const status = element('p', 'Kontrollerar spelarens laguppställningar…');
  status.setAttribute('role', 'status');
  const games = matchList();
  const { filterLabel, teamFilter } = matchTeamFilter();
  const friendlyLabel = element('label', '', 'played-friendly-filter');
  const friendlyOnly = element('input');
  friendlyOnly.type = 'checkbox';
  friendlyLabel.append(friendlyOnly, document.createTextNode(' Visa bara träningsmatcher'));
  const lineups = new Map();
  let candidates;
  let incompleteSchedule = false;
  let query = 0;
  const legend = element('ul', '', 'calendar-legend calendar-series-legend');
  legend.setAttribute('aria-label', 'Serier i spelade matcher');
  legend.hidden = true;
  friendlyLabel.hidden = !includeFriendlies;
  panel.append(element('summary', 'Spelade matcher', 'series-heading'), filterLabel, friendlyLabel, status, legend, games.list, games.navigation);
  teamFilter.addEventListener('input', () => {
    if (candidates) void show();
  });
  friendlyOnly.addEventListener('change', () => {
    if (candidates) void show();
  });

  async function load() {
    const candidates = new Map();
    const series = seriesForEntries(entries);
    const friendly = includeFriendlies ? await discoverFriendlySeries(entries) : { series: [], incomplete: false };
    incompleteSchedule = friendly.incomplete;
    for (const [id, group] of friendly.series) {
      if (!series.has(id)) series.set(id, group);
      else for (const team of group.teams) series.get(id).teams.add(team);
    }
    await collectSchedules([...series], () => panel.isConnected, async ([id, { teams, league }]) => {
      let rows;
      try {
        ({ rows } = await getCurrentGames(id));
      } catch {
        incompleteSchedule = true;
        rows = await getGames(id).catch(() => []);
      }
      for (const game of rows) {
        const [date, pairing, score, , path, details] = game;
        if (season !== undefined && seasonStart(date) !== season) continue;
        if (details?.live || !/^\d+\s*-\s*\d+/.test(score)) continue;
        const clubs = pairing.split(' - ', 2).filter(team => teams.has(team));
        if (!clubs.length) continue;
        const key = path || matchKey(game);
        if (!candidates.has(key)) candidates.set(key, { game, id, clubs: new Set(), leagues: new Set() });
        candidates.get(key).leagues.add(seriesLabel(league, id));
        for (const club of clubs) candidates.get(key).clubs.add(club);
      }
      return [];
    }, () => { incompleteSchedule = true; });

    return [...candidates.values()].sort((a, b) => b.game[0].localeCompare(a.game[0]));
  }

  async function show() {
    const request = ++query;
    const words = normalize(teamFilter.value).split(' ').filter(Boolean);
    const onlyFriendlies = friendlyOnly.checked;
    const newest = candidates.filter(({ game, leagues }) =>
      (!onlyFriendlies || [...leagues].some(league => /^träningsmatch/i.test(league)))
      && (!words.length || matchesTeamFilter(game[1].split(' - ', 2), words)));
    let incomplete = incompleteSchedule;
    const displayedLeagues = new Set();
    const found = [];
    const limit = words.length || onlyFriendlies ? Infinity : 5;
    const renderRow = ({ game, id, leagues }) => gameRow(game, undefined, id, { leagues });
    status.textContent = 'Kontrollerar spelarens laguppställningar…';
    games.setRows([], renderRow);
    renderLeagueLegend(legend, displayedLeagues);
    for (let index = 0; index < newest.length && found.length < limit; index += 4) {
      if (!panel.isConnected || request !== query) return;
      const batch = newest.slice(index, index + 4);
      const results = await trackLoading(Promise.all(batch.map(match => {
        if (!lineups.has(match)) {
          lineups.set(match, playerInLineup(match.game[4], name, match.clubs).catch(() => null));
        }
        return lineups.get(match);
      })));
      for (const [offset, included] of results.entries()) {
        if (included === null) incomplete = true;
        if (!included) continue;
        const match = batch[offset];
        found.push(match);
        for (const league of match.leagues) displayedLeagues.add(league);
        if (found.length === limit) break;
      }
    }
    if (!panel.isConnected || request !== query) return;
    games.setRows(found, renderRow);
    renderLeagueLegend(legend, displayedLeagues);
    const result = found.length
      ? 'Visar avslutade matcher där spelaren finns i Swehockeys laguppställning.'
      : onlyFriendlies ? 'Inga spelade träningsmatcher kunde bekräftas för spelaren.'
        : words.length ? 'Inga bekräftade spelade matcher matchar lagnamnet.'
        : 'Inga spelade matcher kunde bekräftas i Swehockeys laguppställningar.';
    status.textContent = incomplete ? `${result} Underlag saknades för vissa matcher eller serier.` : result;
  }

  panel.addEventListener('toggle', async function start() {
    if (!panel.open) return;
    panel.removeEventListener('toggle', start);
    candidates = await trackLoading(load());
    void show();
  });
  return panel;
}
