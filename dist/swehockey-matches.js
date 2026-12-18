export const swehockey = 'https://stats.swehockey.se';

const text = node => node?.textContent.replace(/\s+/g, ' ').trim() ?? '';
const eventsPath = node => [...node.querySelectorAll('a[href]')]
  .map(link => link.getAttribute('href').match(/\/Game\/Events\/\d+/)?.[0]).find(Boolean);

function groupId(path) {
  return path?.match(/^\/ScheduleAndResults\/(?:Overview|Schedule|Live)\/(\d+)$/)?.[1];
}

const overviewPages = new Map();

function overview(id) {
  if (!overviewPages.has(id)) {
    overviewPages.set(id, readPage('Overview', id).catch(error => {
      overviewPages.delete(id);
      throw error;
    }));
  }
  return overviewPages.get(id);
}

export async function historicalSeries(id, season, { fresh = false } = {}) {
  const load = fresh ? id => readPage('Overview', id) : overview;
  const page = await load(id);
  const option = [...page.querySelectorAll('#content select option')]
    .find(entry => text(entry) === season && groupId(entry.value));
  const seasonLink = [...page.querySelectorAll('#menuUl li > a[href]')]
    .find(link => text(link) === season && groupId(link.getAttribute('href')));
  const target = groupId(option?.value ?? seasonLink?.getAttribute('href'));
  if (!target) return [];
  const archive = await load(target);
  const groups = new Map([[target, '']]);
  const menu = archive.querySelector('#menuUl');
  const links = [...(menu?.querySelectorAll('li > a[href]') ?? [])];
  const selectedSeason = links.find(link => text(link) === season && groupId(link.getAttribute('href')) === target);
  const groupsInSeason = selectedSeason ? [...selectedSeason.parentElement.querySelectorAll('li > a[href]')] : links;
  for (const link of groupsInSeason) {
    const path = link.getAttribute('href');
    const group = groupId(path);
    const label = text(link);
    if (group && !/^(?:schedule(?: & results)?|live|overview|\d{4}-\d{2})$/i.test(label)) groups.set(group, label);
  }
  return [...groups];
}

export function readSchedule(page) {
  const games = [];
  let day = '';
  for (const row of page.querySelectorAll('#groupStandingResultContent tr')) {
    const cells = [...row.cells];
    const index = cells.findIndex(cell => cell.querySelector('.dateLink'));
    if (index < 0 || cells.length < index + 4) continue;
    const time = text(cells[index]);
    day = cells.slice(0, index + 1).map(text).join(' ').match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? day;
    const rawPairing = text(cells[index + 1]);
    const score = text(cells[index + 2]);
    const postponed = /\bpostponed\b/i.test(rawPairing) || /\bpostponed\b/i.test(score);
    const pairing = rawPairing.replace(/\bpostponed\b/gi, '').replace(/\s+/g, ' ').trim();
    if (!day || !pairing.includes(' - ')) continue;
    const clock = time.match(/\d{2}:\d{2}/)?.[0];
    const sourceId = cells[index].querySelector('.dateLink .lnkTooltip')?.getAttribute('title');
    games.push([clock ? `${day} ${clock}` : day, pairing, score,
      text(cells.at(-1)), eventsPath(row) ?? '', { sourceId, ...(postponed ? { postponed: true } : {}) }]);
  }
  return games.sort((a, b) => a[0].localeCompare(b[0]));
}

export function readStandings(page) {
  const groups = [];
  for (const table of page.querySelectorAll('#groupStandingResultContent table.tblContent')) {
    if (!/^(?:Group )?Standings\b/i.test(text(table.querySelector(':scope > tbody > tr h2')))) continue;
    let headers;
    const rows = [];
    for (const row of table.rows) {
      const cells = [...row.cells].filter(cell => !cell.classList.contains('d-sm-none'));
      const values = cells.map(text);
      if (values[0] === 'RK' && values.includes('Team')) headers = values;
      else if (headers && values.length === headers.length && cells[0]?.tagName === 'TD'
        && values[headers.indexOf('Team')] && /^\d*$/.test(values[0])) rows.push(values);
    }
    if (headers && rows.length) groups.push({ title: text(table.querySelector('h2')), headers, rows });
  }
  return groups;
}

export function readLivePhase(phase, heading = '') {
  if (/\b(?:final|finished|postponed|cancelled|game over|game ended|full time)\b|^ended$/i.test(phase)) return null;
  const livePattern = /\b(?:live|in progress|ongoing|period|intermission|overtime|shootout|gws|p[1-9]\d*|ot)\b/i;
  if (!livePattern.test(phase) && !livePattern.test(heading)) return null;
  if (/\b(?:scheduled|not started|upcoming|starts at|face[- ]?off)\b/i.test(phase)) return null;
  const periodPattern = /\b(?:period\s*([1-9]\d*)|([1-9]\d*)(?:st|nd|rd|th)?\s+period|p\s*([1-9]\d*))\b/i;
  const match = phase.match(periodPattern);
  const number = match?.slice(1).find(Boolean);
  const state = /\b(?:intermission|period (?:break|pause)|period ended|end of (?:the )?period)\b/i.test(phase) ? 'Periodpaus'
    : /\b(?:shootout|gws)\b/i.test(phase) ? 'Straffar'
    : /\b(?:overtime|ot)\b/i.test(phase) ? 'Förlängning' : '';
  // A bare time in the live listing can be a scheduled puck drop.
  const bareTime = /^\d{1,3}:[0-5]\d$/.test(phase);
  const activeSection = /\b(?:in progress|ongoing)\b/i.test(heading);
  if (bareTime && !activeSection) return null;
  const clock = livePattern.test(phase) || bareTime
    ? phase.match(/\b\d{1,3}:[0-5]\d\b/)?.[0] : undefined;
  return { live: true, period: number ? `Period ${number}` : undefined, liveState: state || undefined, clock };
}

export function formatLivePhase({ live, period, liveState, clock } = {}) {
  if (!live) return '';
  return [liveState || period || 'Pågår', liveState === 'Periodpaus' ? period : '', clock].filter(Boolean).join(' · ');
}

export function applyLiveScores(games, page, today) {
  const active = [];
  for (const row of page.querySelectorAll('.row.d-sm-flex')) {
    const result = row.querySelector('.Result');
    if (!result) continue;
    const phase = text(row.querySelector('.col-12.m-0.text-left'));
    const heading = text(row.closest('.bgContainer')?.querySelector('.pageSubTitle'));
    const live = readLivePhase(phase, heading);
    if (!live) continue;
    const teams = [...row.querySelectorAll('.h2')].map(text);
    if (teams.length === 2) active.push({
      pairing: teams.join(' - '), score: text(result.querySelector('a')), path: eventsPath(result), live
    });
  }

  return games.map(game => {
    const [date, pairing, score, venue, path, metadata] = game;
    if (!date.startsWith(today)) return game;
    const candidates = active.filter(match => match.pairing === pairing);
    const exact = path && candidates.find(match => match.path === path);
    const uniqueSchedule = games.filter(row => row[0].startsWith(today) && row[1] === pairing).length === 1;
    const match = exact || (candidates.length === 1 && uniqueSchedule
      && (!path || !candidates[0].path) ? candidates[0] : undefined);
    return match ? [date, pairing, match.score || score, venue, match.path || path, { ...metadata, ...match.live }] : game;
  });
}

async function readPage(view, id) {
  const response = await fetch(`${swehockey}/ScheduleAndResults/${view}/${id}`, {
    cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(5500)
  });
  if (!response.ok) throw new Error('Swehockey unavailable');
  return new DOMParser().parseFromString(await response.text(), 'text/html');
}

export async function currentSchedule(id, today) {
  const schedule = readSchedule(await readPage('Schedule', id));
  if (!schedule.length) throw new Error('No schedule found');
  const containsToday = schedule.some(([date]) => date.startsWith(today));
  const live = containsToday ? await readPage('Live', id).catch(() => null) : null;
  return {
    rows: live ? applyLiveScores(schedule, live, today) : schedule,
    checkedAt: new Date().toISOString(),
    liveChecked: !containsToday || !!live
  };
}
