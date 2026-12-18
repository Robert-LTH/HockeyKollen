import { trackLoading } from './loading.js';
import { loadData } from './data-cache.js';
import { gameRow, getGames, seriesLabel } from './series.js';
import { playerEvents } from './match-details.js';
import { normalize } from './player-search.js';
import { currentSchedule, swehockey } from './swehockey-matches.js';
import { stockholmTime } from './calendar.js';

const cache = new Map();
const historicalCache = new Map();

const skaterFields = [
  ['GP', 'Spelade matcher'], ['G', 'Mål'], ['A', 'Assist'], ['TP', 'Poäng'], ['PIM', 'Utvisningsminuter']
];
const goalieFields = [
  ['GPI', 'Matcher i mål'], ['SVS%', 'Räddningsprocent'], ['GAA', 'Insläppta mål per 60 min'],
  ['SVS', 'Räddningar'], ['GA', 'Insläppta mål'], ['MIP', 'Speltid'], ['SO', 'Hållna nollor']
];

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

async function loadSeries(id) {
  if (!cache.has(id)) {
    cache.set(id, loadData(`player-stats/${id}.json`).catch(error => {
      cache.delete(id);
      throw error;
    }));
  }
  return cache.get(id);
}

function loadHistoricalSeries(id, fresh) {
  if (fresh || !historicalCache.has(id)) {
    const request = fetch(`${swehockey}/Teams/Info/PlayersByTeam/${id}`, {
      credentials: 'omit', cache: fresh ? 'reload' : 'default', signal: AbortSignal.timeout(8000)
    }).then(async response => {
      if (!response.ok) throw new Error('Player statistics unavailable');
      return new DOMParser().parseFromString(await response.text(), 'text/html');
    }).catch(error => {
      if (historicalCache.get(id) === request) historicalCache.delete(id);
      throw error;
    });
    historicalCache.set(id, request);
  }
  return historicalCache.get(id);
}

async function historicalRecord(id, anchorId, team, name, fresh) {
  const page = await loadHistoricalSeries(id, fresh);
  const anchor = page.getElementById(anchorId) ?? page.getElementById(team);
  const container = anchor?.nextElementSibling;
  if (!container?.matches('table.tblBorderNoPad')) return undefined;
  const record = {};
  const fields = new Set([...skaterFields, ...goalieFields].map(([key]) => key).concat('SOG'));
  const text = cell => cell.textContent.replace(/\s+/g, ' ').trim();
  for (const table of container.querySelectorAll('table.tblContent')) {
    let headers = [];
    for (const row of table.rows) {
      const cells = [...row.cells];
      if (cells.some(cell => cell.tagName === 'TH')) {
        const labels = cells.map(text);
        if (labels.includes('Name')) headers = labels;
        continue;
      }
      if (!headers.length || cells.length !== headers.length) continue;
      const [surname, given] = text(cells[headers.indexOf('Name')]).split(', ', 2);
      if (!given || `${given} ${surname}` !== name) continue;
      for (const [index, key] of headers.entries()) {
        const value = text(cells[index]);
        if (fields.has(key) && value) record[key] = value;
      }
    }
  }
  return Object.keys(record).length ? record : undefined;
}

// Pages only includes the search index, not per-series match snapshots.
// Fetch the schedule on demand for live players or when a local snapshot is absent.
async function eventSchedule(id, { historical, live }) {
  const fetchSchedule = async () => (await currentSchedule(id, stockholmTime(new Date()).slice(0, 10))).rows;
  if (historical) return fetchSchedule();
  if (live) return fetchSchedule().catch(() => getGames(id));
  return getGames(id).catch(fetchSchedule);
}

async function showEvents(panel, sources, key, label, expected) {
  const status = element('p', 'Hämtar matchhändelser…');
  status.setAttribute('role', 'status');
  const list = element('ol', '');
  list.className = 'games';
  panel.replaceChildren(element('h6', label), status, list);
  const games = new Map();
  let failed = false;
  await Promise.all(sources.map(async ({ id, team, historical, live, values, league }) => {
    if (!(Number(values[key]) > 0)) return;
    try {
      const rows = await eventSchedule(id, { historical, live });
      for (const game of rows) {
        const [date, teams, score, , path] = game;
        if (score && path && teams.split(' - ').some(side => normalize(side) === normalize(team))) {
          games.set(path, { date, game, id, historical, league });
        }
      }
    } catch { failed = true; }
  }));
  const queue = [...games].sort((a, b) => b[1].date.localeCompare(a[1].date));
  const results = new Map();
  async function worker() {
    while (queue.length && status.isConnected) {
      const [path, game] = queue.shift();
      try {
        results.set(game, { path, rows: await playerEvents(path, sources[0].name) });
      } catch { failed = true; }
      status.textContent = 'Kontrollerar matcher… ' + results.size + ' av ' + games.size;
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  for (const [game, { path, rows }] of results) {
    for (const row of rows) {
      if (row.key !== key && !(key === 'TP' && ['A', 'G'].includes(row.key))) continue;
      const kind = { G: 'Mål', A: 'Assist', PIM: 'Utvisning' }[row.key];
      list.append(gameRow(game.game.slice(), '', game.id, {
        archive: game.historical, leagues: [seriesLabel(game.league, game.id)],
        eventLabel: [row.period, row.time, kind, row.detail].join(' · ')
      }));
    }
  }
  const count = list.childElementCount;
  status.textContent = (key === 'PIM' ? count + ' utvisningar hittades · ' + expected + ' rapporterade minuter'
    : count + ' händelser hittades · ' + expected + ' rapporterade') +
    (failed || !games.size ? '. Vissa matchuppgifter saknas.' : '');
}

function metrics(values, fields, sources, panel, disclosure) {
  const list = element('dl', '');
  for (const [key, label] of fields) {
    if (values[key] === undefined) continue;
    const pair = element('div', '');
    const value = key === 'SVS%' ? `${values[key].replace('.', ',')} %` : values[key].replace('.', ',');
    pair.append(element('dt', label), element('dd', value));
    if (sources && key !== 'GP' && Number(value) > 0) {
      const button = element('button', value);
      button.type = 'button';
      button.setAttribute('aria-label', label + ' ' + value + ' – visa matchhändelser');
      button.setAttribute('aria-expanded', 'false');
      button.onclick = () => {
        const open = !disclosure.open || button.getAttribute('aria-expanded') === 'false';
        for (const other of list.querySelectorAll('button')) other.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-expanded', String(open));
        disclosure.hidden = false;
        disclosure.open = open;
        if (open) {
          disclosure.ontoggle = () => button.setAttribute('aria-expanded', String(disclosure.open));
          disclosure.firstElementChild.textContent = 'Matchhändelser – ' + label;
          void trackLoading(showEvents(panel, sources, key, label, value));
        }
      };
      pair.lastChild.replaceChildren(button);
    }
    list.append(pair);
  }
  return list;
}

function sumField(records, key) {
  const values = records.flatMap(record => /^\d+$/.test(record[key] ?? '') ? [Number(record[key])] : []);
  return values.length ? String(values.reduce((total, value) => total + value, 0)) : undefined;
}

function timeInSeconds(value) {
  if (!/^\d+:\d{2}$/.test(value ?? '')) return undefined;
  const [minutes, seconds] = value.split(':').map(Number);
  return minutes * 60 + seconds;
}

function totalStatistics(records) {
  const totals = {};
  for (const [key] of skaterFields) totals[key] = sumField(records, key);

  const goalies = records.filter(record => goalieFields.some(([key]) => record[key] !== undefined));
  for (const key of ['GPI', 'SVS', 'GA', 'SO']) totals[key] = sumField(goalies, key);

  const minutes = goalies.map(record => timeInSeconds(record.MIP));
  const totalSeconds = minutes.reduce((total, value) => total + (value ?? 0), 0);
  if (minutes.some(value => value !== undefined)) {
    totals.MIP = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
  }
  const shots = sumField(goalies, 'SOG');
  if (Number(shots) > 0 && goalies.every(record => /^\d+$/.test(record.SOG) && /^\d+$/.test(record.SVS))) {
    totals['SVS%'] = (Number(totals.SVS) / Number(shots) * 100).toFixed(2);
  }
  if (totalSeconds > 0 && minutes.every(value => value !== undefined)
      && goalies.every(record => /^\d+$/.test(record.GA))) {
    totals.GAA = (Number(totals.GA) * 3600 / totalSeconds).toFixed(2);
  }
  return totals;
}

function appendMetrics(card, values, sources, goalieHeading = 'h5') {
  const panel = element('section', '');
  panel.className = 'stat-events';
  const disclosure = element('details', '');
  disclosure.className = 'stat-event-disclosure';
  disclosure.hidden = true;
  disclosure.append(element('summary', 'Matchhändelser'), panel);
  const skater = metrics(values, skaterFields, sources, panel, disclosure);
  const goalie = metrics(values, goalieFields);
  if (skater.childElementCount) card.append(skater, disclosure);
  if (goalie.childElementCount) card.append(element(goalieHeading, 'Målvaktsstatistik'), goalie);
}

export function playerStatisticsPanel(message) {
  const panel = element('section', '');
  panel.className = 'series-panel player-statistics';
  const status = element('p', message);
  status.setAttribute('role', 'status');
  panel.append(element('h3', 'Spelarstatistik'), status);
  return panel;
}

export function playerStatistics(player, rosters, { historical = false, live = false, fresh = false } = {}) {
  const panel = playerStatisticsPanel('Laddar spelarstatistik…');
  const status = panel.querySelector('[role="status"]');

  const entries = [...new Map(player.entries.map(entry => [entry.path, entry])).values()];
  const requests = entries.map(async entry => {
    const id = entry.path.match(/\/(\d+)#/)?.[1];
    const teammates = [...(rosters.get(entry.path)?.values() ?? [])];
    const matching = teammates.filter(person => person.name === player.name);
    let values;
    let liveSource = live;
    if (matching.length === 1 && id) {
      if (historical || live) {
        values = await historicalRecord(id, entry.path.split('#')[1], entry.team, player.name, fresh);
      } else {
        try {
          const teams = await loadSeries(id);
          const team = Object.hasOwn(teams, entry.team) ? teams[entry.team] : {};
          if (Object.hasOwn(team, player.name)) values = team[player.name];
        } catch {
          // Older indexed favorites must still work without generated statistics files.
          liveSource = true;
          values = await historicalRecord(id, entry.path.split('#')[1], entry.team, player.name, fresh);
        }
      }
    }
    return { id, league: entry.league, historical, live: liveSource, name: player.name, team: entry.team, ambiguous: matching.length > 1, values };
  });
  trackLoading(Promise.allSettled(requests)).then(outcomes => {
    const missing = outcomes.some(outcome => outcome.status === 'rejected');
    status.textContent = missing ? 'Statistiken för vissa serier kunde inte läsas.' : 'Källa: Swehockey';
    const records = outcomes.flatMap(outcome => {
      if (outcome.status !== 'fulfilled' || !Object.keys(outcome.value.values ?? {}).length) return [];
      return [outcome.value];
    });
    const total = element('article', '');
    total.className = 'statistics-card statistics-total';
    const header = element('header', '');
    header.className = 'statistics-total-header';
    const toggle = element('button', '');
    toggle.className = 'statistics-total-toggle';
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Stäng Totalt');
    const body = element('div', '');
    body.className = 'statistics-total-body';
    toggle.addEventListener('click', () => {
      body.hidden = !body.hidden;
      toggle.setAttribute('aria-label', body.hidden ? 'Visa Totalt' : 'Stäng Totalt');
      toggle.setAttribute('aria-expanded', String(!body.hidden));
    });
    header.append(element('h4', 'Totalt'), toggle);
    total.append(header, body);
    if (records.length) {
      const seriesLabel = records.length === 1 ? '1 serie eller grupp' : `${records.length} serier eller grupper`;
      body.append(element('p', `Vald spelare: ${player.name}`), element('p', `Rapporterad statistik från ${seriesLabel}`));
      appendMetrics(body, totalStatistics(records.map(record => record.values)), records);
    } else {
      body.append(element('p', 'Ingen rapporterad statistik att summera.'));
    }
    panel.append(total);
  });

  function forGroup(id) {
    const section = element('section', '');
    section.className = 'group-statistics';
    const heading = element('h5', 'Spelarstatistik i gruppen');
    const message = element('p', 'Laddar spelarstatistik…');
    message.setAttribute('role', 'status');
    section.append(heading, element('p', `Vald spelare: ${player.name}`), message);

    const groupRequests = requests.filter((_, index) => entries[index].path.split('#')[0].endsWith(`/${id}`));
    Promise.allSettled(groupRequests).then(outcomes => {
      const cards = outcomes.map(outcome => {
        const card = element('article', '');
        card.className = 'statistics-card';
        if (outcome.status === 'rejected') {
          card.append(element('p', 'Statistiken för gruppen kunde inte läsas.'));
          return card;
        }
        const { team, values, ambiguous } = outcome.value;
        card.append(element('h6', team));
        if (values && Object.keys(values).length) {
          appendMetrics(card, values, [outcome.value], 'h6');
        } else {
          card.append(element('p', ambiguous ? 'Swehockey listar flera spelare med samma namn i truppen.' : 'Ingen spelarstatistik rapporterad.'));
        }
        return card;
      });
      if (cards.length) message.replaceWith(...cards);
      else message.textContent = 'Ingen spelarstatistik rapporterad.';
    });
    return section;
  }
  return { total: panel, forGroup };
}
