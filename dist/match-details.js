import { trackLoading } from './loading.js';
import { playerSearchLink } from './player-search.js';

const source = 'https://stats.swehockey.se';
const views = [['LineUps', 'Laguppställning'], ['Events', 'Händelser'], ['Reports', 'Rapporter']];
const reportNames = new Map([
  ['Official Line Up', 'Officiell laguppställning'],
  ['Official Team Roster', 'Officiell spelartrupp'],
  ['Official Game Report', 'Officiell matchrapport'],
  ['Game Summary', 'Matchsammanfattning'],
  ['Player Summary', 'Spelarsammanfattning']
]);
const positions = {
  gk: 'Målvakt', lw: 'Vänsterforward', ce: 'Center', rw: 'Högerforward',
  ld: 'Vänsterback', rd: 'Högerback'
};
const pages = new Map();
let lineupId = 0;
const liveChecked = new Map();

function node(tag, text = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function clean(element) {
  return element?.textContent.replace(/\s+/g, ' ').trim() ?? '';
}

async function getPage(view, id) {
  const path = `/Game/${view}/${id}`;
  if (!pages.has(path)) {
    const request = fetch(source + path, {
      cache: 'no-cache', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000)
    }).then(async response => {
      if (!response.ok) throw new Error('Match details unavailable');
      const bytes = await response.arrayBuffer();
      let markup;
      try {
        markup = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        markup = new TextDecoder('windows-1252').decode(bytes);
      }
      return new DOMParser().parseFromString(markup, 'text/html');
    }).catch(error => {
      if (pages.get(path) === request) pages.delete(path);
      throw error;
    });
    pages.set(path, request);
  }
  return pages.get(path);
}

export function invalidateMatchDetails(path) {
  const id = path?.match(/^\/Game\/Events\/(\d+)$/)?.[1];
  if (!id) return;
  liveChecked.delete(id);
  for (const [view] of views) pages.delete(`/Game/${view}/${id}`);
}

function lineupPlayer(player) {
  const text = clean(player);
  const match = text.match(/^(\d+)\.\s*(.+?),\s*(.+)$/);
  const starter = player.classList.contains('red');
  return match
    ? { number: match[1], name: `${match[3]} ${match[2]}`, starter }
    : { name: text, starter };
}

function readLineups(page) {
  const teams = [];
  let team;
  let group;
  for (const row of page.querySelectorAll('#groupStandingResultContent tr')) {
    const heading = row.querySelector(':scope > th.tdSubTitle > h3');
    if (heading && row.closest('table').querySelector('.lineUpPlayer')) {
      team = { name: clean(heading), players: [], goalies: [], lines: new Map(), extras: [] };
      teams.push(team);
      group = '';
      continue;
    }
    if (!team) continue;

    const first = row.cells[0];
    const groupCell = first?.matches('th, td[rowspan]') && first.querySelector(':scope > strong') ? first : null;
    const label = clean(groupCell?.querySelector(':scope > strong'));
    if (label) group = label;
    const cells = [...row.cells].filter(cell => cell.tagName === 'TD' && cell !== groupCell);
    let column = 0;
    const line = group.match(/^(\d+)(?:st|nd|rd|th) Line$/i)?.[1];
    const defense = cells.length === 4 && cells.map(cell => cell.colSpan).join(',') === '1,2,2,1';
    const forwards = cells.length === 3 && cells.every(cell => cell.colSpan === 2);

    for (const cell of cells) {
      const players = [...cell.querySelectorAll(':scope > .lineUpPlayer')].map(lineupPlayer);
      team.players.push(...players);
      if (/^Goalies$/i.test(group)) {
        for (const player of players) player.position = 'gk';
        team.goalies.push(...players);
      } else if (line && (defense || forwards)) {
        if (!team.lines.has(line)) team.lines.set(line, {});
        const slots = defense ? { 1: 'ld', 3: 'rd' } : { 0: 'lw', 2: 'ce', 4: 'rw' };
        const position = slots[column];
        if (players.length && position) {
          players[0].position = position;
          team.lines.get(line)[position] = players[0];
        }
        team.extras.push(...players.slice(position ? 1 : 0));
      } else {
        team.extras.push(...players);
      }
      column += cell.colSpan;
    }
  }
  return teams.filter(team => team.goalies.length || team.lines.size || team.extras.length);
}

export async function playerInLineup(path, name, clubs) {
  const id = path?.match(/^\/Game\/Events\/(\d+)$/)?.[1];
  if (!id) return null;
  const normalize = value => value.normalize('NFC').toLocaleLowerCase('sv');
  const clubNames = new Set([...clubs].map(normalize));
  const lineups = readLineups(await getPage('LineUps', id)).filter(team =>
    clubNames.has(normalize(team.name)) || clubNames.has(normalize(team.name.replace(/\s+\([^()]+\)$/, ''))));
  if (!lineups.length) return null;
  const playerName = normalize(name);
  return lineups.some(({ players }) => players.some(player => normalize(player.name) === playerName));
}

function rinkPlayer(player, role) {
  const slot = node('div');
  slot.className = 'rink-player';
  slot.append(node('span', role));
  if (!player) {
    slot.append(node('small', 'Ingen angiven'));
    return slot;
  }
  if (player.number) slot.append(node('b', '#' + player.number));
  const name = node('strong');
  name.append(playerSearchLink(player.name));
  slot.append(name);
  return slot;
}

function halfRink(team, players, goalie, goalieRole) {
  const rink = node('div');
  rink.className = 'lineup-rink';
  rink.setAttribute('role', 'group');
  rink.setAttribute('aria-label', `Halv rink för ${team.name}`);
  const markings = node('div');
  markings.className = 'rink-markings';
  markings.setAttribute('aria-hidden', 'true');
  for (const name of ['center-line', 'center-circle', 'blue-line', 'neutral-left', 'neutral-right',
    'circle-left', 'circle-right', 'goal-line', 'crease', 'net']) {
    const mark = node('i');
    mark.className = `rink-mark rink-${name}`;
    markings.append(mark);
  }
  const forwards = node('div');
  forwards.className = 'rink-forwards';
  forwards.append(rinkPlayer(players.lw, positions.lw), rinkPlayer(players.ce, positions.ce), rinkPlayer(players.rw, positions.rw));
  const defense = node('div');
  defense.className = 'rink-defense';
  defense.append(rinkPlayer(players.ld, positions.ld), rinkPlayer(players.rd, positions.rd));
  const goal = node('div');
  goal.className = 'rink-goalies';
  goal.append(rinkPlayer(goalie, goalieRole));
  rink.append(markings, forwards, defense, goal);
  return rink;
}

function lineupRink(team) {
  const section = node('section');
  section.className = 'lineup-team';
  section.append(node('h5', team.name));
  const lines = [...team.lines].sort(([a], [b]) => Number(a) - Number(b));
  const starter = team.goalies.find(player => player.starter);
  const onIce = starter ?? (team.goalies.length === 1 ? team.goalies[0] : undefined);
  const otherGoalies = team.goalies.filter(player => player !== onIce);
  const goalieRole = starter ? 'Startmålvakt' : 'Målvakt';

  if (lines.length) {
    const group = `lineup-${++lineupId}`;
    const tablist = node('div');
    tablist.className = 'lineup-tabs';
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('aria-label', `Femmor för ${team.name}`);
    section.append(tablist);
    const tabs = lines.map(([number, players], index) => {
      const tab = node('button', `Femma ${number}`);
      const panel = node('div');
      tab.type = 'button';
      tab.id = `${group}-tab-${index}`;
      panel.id = `${group}-panel-${index}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panel.tabIndex = 0;
      panel.append(halfRink(team, players, onIce, goalieRole));
      tablist.append(tab);
      section.append(panel);
      tab.addEventListener('click', () => select(index));
      tab.addEventListener('keydown', event => {
        const next = {
          ArrowLeft: (index + lines.length - 1) % lines.length,
          ArrowRight: (index + 1) % lines.length,
          Home: 0, End: lines.length - 1
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        select(next);
        tabs[next].tab.focus();
      });
      return { tab, panel };
    });
    function select(selected) {
      tabs.forEach(({ tab, panel }, index) => {
        tab.setAttribute('aria-selected', String(index === selected));
        tab.tabIndex = index === selected ? 0 : -1;
        panel.hidden = index !== selected;
      });
    }
    select(0);
  } else {
    section.append(halfRink(team, {}, onIce, goalieRole));
  }
  for (const [label, players] of [['Övriga målvakter', otherGoalies], ['Övriga spelare', team.extras]]) {
    if (!players.length) continue;
    const list = node('ul');
    for (const player of players) {
      const item = node('li');
      if (player.number) item.append(`#${player.number} `);
      item.append(playerSearchLink(player.name));
      list.append(item);
    }
    section.append(node('h6', label), list);
  }
  return section;
}

function lineupList(team) {
  const section = node('section');
  section.className = 'lineup-team';
  const list = node('ul');
  list.className = 'lineup-player-list';
  for (const player of team.players) {
    const row = node('li');
    row.append(playerSearchLink(player.name, player.number ? '#' + player.number + ' ' + player.name : player.name), node('span', positions[player.position] ?? 'Position saknas'));
    list.append(row);
  }
  section.append(node('h5', team.name), list);
  return section;
}

function lineups(page) {
  const teams = readLineups(page);
  if (!teams.length) return [];

  const controls = node('div');
  controls.className = 'match-detail-controls lineup-view-controls';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Visning av laguppställningen');
  const rinkButton = node('button', 'Rink');
  const listButton = node('button', 'Lista');
  rinkButton.type = listButton.type = 'button';
  controls.append(rinkButton, listButton);

  const rink = node('div');
  const list = node('div');
  function select(showList) {
    rink.hidden = showList;
    list.hidden = !showList;
    rinkButton.setAttribute('aria-pressed', String(!showList));
    listButton.setAttribute('aria-pressed', String(showList));
    if (showList && !list.childElementCount) list.append(...teams.map(lineupList));
    if (!showList && !rink.childElementCount) rink.append(...teams.map(lineupRink));
  }
  rinkButton.addEventListener('click', () => select(false));
  listButton.addEventListener('click', () => select(true));
  select(false);
  return [controls, rink, list];
}

function eventKind(action, description) {
  const text = [action, ...description].join(' ');
  if (/^\d+\s*[-–]\s*\d+\b|^goal\b/i.test(action)) return ['goal', '●', 'Mål'];
  if (/^TO$/i.test(action) || /\btime[ -]?out\b/i.test(text)) return ['timeout', 'Ⅱ', 'Timeout'];
  if (/^PS$/i.test(action) || /\b(?:missed|saved) penalty shot\b/i.test(text)) return ['shot', '◎', 'Straffslag'];
  if (/\d+\s*min\b|\bpenalty\b|penaltyshot/i.test(text)) return ['penalty', '⚑', 'Utvisning'];
  if (/^GK\b/i.test(action) || /\bgoalkeeper\b|\bgoalie\b/i.test(text)) return ['goalie', '⇄', 'Målvaktshändelse'];
  if (/\b(?:period|game) (?:start|end)|\b(?:start|end) of (?:period|game)/i.test(text)) return ['clock', '◷', 'Periodhändelse'];
  return ['other', '•', 'Händelse'];
}

function eventPeriod(key, label) {
  const section = node('details');
  section.className = 'event-period';
  section.dataset.period = key;
  const list = node('ol');
  list.className = 'match-events';
  section.append(node('summary', label), list);
  return { section, list, entries: [] };
}

function* eventParts(cells) {
  let first = true;
  for (const cell of cells) {
    if (!clean(cell)) continue;
    if (!first) yield { text: ' · ' };
    first = false;
    const content = cell.cloneNode(true);
    for (const block of content.querySelectorAll('br, div')) {
      block.before(' · ');
    }
    const description = clean(content).replace(/^·\s*/, '');
    const names = /\b\d+\.\s+([\p{L}\p{M}'’ -]+),\s*([\p{L}\p{M}'’ -]+)(?=\s*(?:[·(]|$))/gu;
    let offset = 0;
    for (const match of description.matchAll(names)) {
      yield { text: description.slice(offset, match.index) };
      yield { name: `${match[2].trim()} ${match[1].trim()}`, text: match[0].trimEnd() };
      offset = match.index + match[0].length;
    }
    yield { text: description.slice(offset) };
  }
}

function eventDescription(cells) {
  const paragraph = node('p');
  for (const { name, text } of eventParts(cells)) {
    paragraph.append(name ? playerSearchLink(name, text) : text);
  }
  return paragraph;
}

export async function playerEvents(path, name) {
  const id = path.match(/^\/Game\/Events\/(\d+)$/)?.[1];
  if (!id) return [];
  const result = [];
  events(await getPage('Events', id), ({ type, cells, time, detail, period }) => {
    if (type !== 'goal' && type !== 'penalty') return;
    const players = [...eventParts(cells)].filter(part => part.name);
    const index = players.findIndex(player => player.name.localeCompare(name, 'sv', { sensitivity: 'accent' }) === 0);
    if (index < 0) return;
    const key = type === 'penalty' ? 'PIM' : index ? 'A' : 'G';
    result.push({ key, time, detail, period });
  });
  return result;
}

function events(page, visit) {
  const content = page.querySelector('#groupStandingResultContent');
  if (!content) return [];
  const sections = new Map(['1', '2', '3'].map(period => [period, eventPeriod(period, `Period ${period}`)]));
  let current;
  for (const row of content.querySelectorAll('tr')) {
    const heading = clean(row.querySelector(':scope > .tdSubTitle > h3'));
    if (heading) {
      const period = heading.match(/^(?:([1-3])(?:st|nd|rd|th)?\s+period|period\s+([1-3]))\b/i);
      current = period ? sections.get(period[1] ?? period[2]) : undefined;
      const extra = /overtime|förlängning/i.test(heading) ? ['ot', 'Förlängning']
        : /shootout|game winning shots|straffläggning/i.test(heading) ? ['so', 'Straffläggning'] : undefined;
      if (!current && extra) {
        if (!sections.has(extra[0])) sections.set(extra[0], eventPeriod(...extra));
        current = sections.get(extra[0]);
      }
      continue;
    }
    if (!current) continue;
    const cells = [...row.cells].map(clean);
    if (!/^\d+:\d{2}$/.test(cells[0])) continue;
    const [time, action, team, ...description] = cells;
    const [type, symbol, label] = eventKind(action ?? '', description);
    const title = [action, team].filter(Boolean).join(' · ');
    if (visit) {
      visit({ type, cells: [...row.cells].slice(3), time, detail: title, period: current.section.querySelector('summary').textContent });
      continue;
    }
    const icon = node('span', symbol);
    icon.className = 'match-event-icon';
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', label);
    icon.title = label;
    const item = node('li');
    item.dataset.event = type;
    const copy = node('div');
    if (title) copy.append(node('strong', title));
    if (description.some(Boolean)) copy.append(eventDescription([...row.cells].slice(3)));
    item.append(icon, node('time', time), copy);
    const [minutes, seconds] = time.split(':').map(Number);
    current.entries.push({ elapsed: minutes * 60 + seconds, item });
  }
  if (visit) return;
  const ordered = [...sections.values()].reverse().sort((a, b) => Number(!!b.entries.length) - Number(!!a.entries.length));
  const newest = ordered.find(period => period.entries.length);
  return ordered.map(({ section, list, entries }) => {
    section.open = section === newest?.section;
    if (entries.length) {
      entries.sort((a, b) => b.elapsed - a.elapsed);
      list.append(...entries.map(({ item }) => item));
    } else {
      list.replaceWith(node('p', 'Inga händelser har publicerats för perioden.'));
    }
    return section;
  });
}

function clockSeconds(value) {
  if (!/^\d+:[0-5]\d$/.test(value ?? '')) return undefined;
  const [minutes, seconds] = value.split(':').map(Number);
  return minutes * 60 + seconds;
}

export function readActivePenalties(page, liveClock) {
  const content = page.querySelector('#groupStandingResultContent');
  const scoreboard = clean(content?.querySelector('.tdInfoArea'));
  if (!content || /final score|game ended|finished/i.test(scoreboard)) return [];
  let elapsed = clockSeconds(liveClock) ??
    clockSeconds(scoreboard.match(/(?:match time|time played|game time)\s*:?\s*(\d+:[0-5]\d)/i)?.[1]);
  const rows = [...content.querySelectorAll('tr')]
    .filter(row => clockSeconds(clean(row.cells[0])) !== undefined)
    .map(row => [...row.cells].map(clean));
  const lastReported = Math.max(-1, ...rows.map(([time]) => clockSeconds(time)));
  if (elapsed === undefined || elapsed < lastReported) elapsed = lastReported;
  return rows.flatMap(([time, action, team, player, description]) => {
    const minutes = Number(action?.match(/^(2|4|5)\s*min$/i)?.[1]);
    if (!minutes || !team) return [];
    const interval = description?.match(/\((\d+:[0-5]\d)\s*[-–]\s*(\d+:[0-5]\d)?\s*\)/);
    const start = clockSeconds(interval?.[1]) ?? clockSeconds(time);
    const officialEnd = clockSeconds(interval?.[2]);
    const end = officialEnd ?? start + minutes * 60;
    if (start > elapsed || end <= elapsed) return [];
    // The protocol can report a shortened end time after a power-play goal.
    // If an end time is missing and a power-play goal followed, wait for that update.
    if (officialEnd === undefined && minutes !== 5 && rows.some(([later, result, scoringTeam]) =>
      scoringTeam !== team && /\(PP[12]?\)/i.test(result) && clockSeconds(later) > start)) return [];
    return [{ team, player, action, description: description?.replace(/\([^()]*\d:\d{2}[^()]*\)\s*$/, '').trim(),
      remaining: end - elapsed }];
  });
}

export function livePenaltyOverview(path, clock) {
  const panel = node('section');
  panel.className = 'live-penalties';
  panel.hidden = true;
  const id = path?.match(/^\/Game\/Events\/(\d+)$/)?.[1];
  if (!id) return panel;
  const interval = 20000;
  async function update() {
    if (Date.now() - (liveChecked.get(id) ?? 0) >= interval) {
      pages.delete(`/Game/Events/${id}`);
      liveChecked.set(id, Date.now());
    }
    try {
      const penalties = readActivePenalties(await getPage('Events', id), clock);
      const list = node('ul');
      for (const { team, player, action, description, remaining } of penalties) {
        const time = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0');
        list.append(node('li', [team, player, action, description, time + ' kvar'].filter(Boolean).join(' · ')));
      }
      panel.replaceChildren(node('h5', 'Pågående utvisningar'), node('small', 'Vid senast rapporterade matchtid'), list);
      panel.hidden = penalties.length === 0;
    } catch {
      panel.hidden = true;
    }
  }
  void update();
  const timer = setInterval(() => {
    if (!panel.isConnected) clearInterval(timer);
    else if (document.visibilityState === 'visible' && panel.closest('.match-card')?.open) void update();
  }, interval);
  return panel;
}

function reports(page, id) {
  const list = node('ul');
  for (const link of page.querySelectorAll('a[href^="/Game/Reports/"]')) {
    const path = link.getAttribute('href');
    if (!new RegExp(`^/Game/Reports/[a-z]+/${id}$`, 'i').test(path)) continue;
    const name = reportNames.get(clean(link)) ?? clean(link);
    const item = node('li');
    const details = node('details');
    details.append(node('summary', name));
    details.addEventListener('toggle', async () => {
      if (!details.open || details.childElementCount > 1) return;
      const status = node('p', 'Laddar rapporten…');
      status.setAttribute('role', 'status');
      details.append(status);
      try {
        const response = await trackLoading(fetch(source + path, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000) }));
        if (!response.ok || !response.headers.get('content-type')?.startsWith('application/pdf')) {
          throw new Error('Report unavailable');
        }
        const url = URL.createObjectURL(await trackLoading(response.blob()));
        const download = node('a', 'Hämta PDF');
        download.href = url;
        download.download = name + '.pdf';
        const viewer = node('object');
        viewer.type = 'application/pdf';
        viewer.data = url;
        viewer.setAttribute('aria-label', name);
        viewer.append(node('p', 'Använd Hämta PDF om förhandsvisningen saknas.'));
        status.replaceWith(download, viewer);
      } catch {
        status.textContent = 'Rapporten kunde inte laddas.';
      }
    });
    item.append(details);
    list.append(item);
  }
  return list.childElementCount ? [list] : [];
}

export function matchDetails(path) {
  const id = path?.match(/^\/Game\/Events\/(\d+)$/)?.[1];
  const details = node('details');
  details.className = 'match-details';
  details.append(node('summary', 'Matchdetaljer'));
  const controls = node('div');
  controls.className = 'match-detail-controls';
  const content = node('div');
  let active;
  let selection = 0;
  details.append(controls, content);

  async function show(view, button) {
    const request = ++selection;
    active?.setAttribute('aria-pressed', 'false');
    active = button;
    button.setAttribute('aria-pressed', 'true');
    const status = node('p', 'Laddar matchdetaljer…');
    status.setAttribute('role', 'status');
    content.replaceChildren(status);
    try {
      const page = await trackLoading(getPage(view, id));
      if (request !== selection) return;
      const items = view === 'LineUps' ? lineups(page) : view === 'Events' ? events(page) : reports(page, id);
      if (items.length) content.replaceChildren(...items);
      else status.textContent = 'Inga uppgifter har publicerats för den här matchen.';
    } catch {
      if (request === selection) status.textContent = 'Uppgifterna kunde inte laddas. Välj fliken igen för att försöka på nytt.';
    }
  }

  if (!id) {
    content.append(node('p', 'Matchdetaljer visas när ett matchprotokoll finns i spelschemat.'));
    return details;
  }
  for (const [view, label] of views) {
    const button = node('button', label);
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => show(view, button));
    controls.append(button);
  }
  details.addEventListener('toggle', () => {
    if (details.open && !active) controls.firstElementChild.click();
  });
  return details;
}
