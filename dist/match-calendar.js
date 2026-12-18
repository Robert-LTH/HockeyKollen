import { stockholmTime } from './calendar.js';
import { applyLeagueBackground, renderLeagueLegend } from './league-colors.js';

const monthName = new Intl.DateTimeFormat('sv-SE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateName = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'full', timeZone: 'UTC' });
const days = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'];
const phases = {
  played: 'Spelade', live: 'Pågående', upcoming: 'Kommande', other: 'Status saknas', activity: 'Aktiviteter', cancelled: 'Inställda', postponed: 'Uppskjutna'
};

export function formatMatchPeriod(period) {
  return period.length === 7 ? monthName.format(new Date(period + '-01')) : period;
}

export function isPostponed([, teams, score, , , metadata]) {
  return !!metadata?.postponed || /\b(?:postponed|uppskjuten|uppskjutet)\b/i.test(score ?? '') || /\bpostponed\b/i.test(teams ?? '');
}

export function matchPhase(game, now = stockholmTime(new Date())) {
  const [date, , score, , , metadata] = game;
  if (isPostponed(game)) return 'postponed';
  if (metadata?.cancelled) return 'cancelled';
  if (metadata?.activity) return 'activity';
  if (metadata?.live) return 'live';
  if (/^\d+\s*[-–]\s*\d+/.test(score)) return 'played';
  if (!score && (date.length === 10 || date.endsWith(' 00:00') ? date.slice(0, 10) >= now.slice(0, 10) : date >= now)) return 'upcoming';
  return 'other';
}

function node(tag, text, className) {
  const result = document.createElement(tag);
  result.textContent = text ?? '';
  if (className) result.className = className;
  return result;
}

function button(label) {
  const control = node('button', label);
  control.type = 'button';
  return control;
}

export function matchCalendar({ onPick }) {
  const panel = node('section', '', 'match-calendar');
  panel.setAttribute('aria-label', 'Kalender');
  const controls = node('div', '', 'calendar-controls');
  const previous = button('Föregående');
  const next = button('Nästa');
  previous.setAttribute('aria-label', 'Föregående månad');
  next.setAttribute('aria-label', 'Nästa månad');
  const heading = button('');
  heading.className = 'calendar-month';
  heading.setAttribute('aria-live', 'polite');
  heading.addEventListener('click', () => onPick(month));
  controls.append(previous, heading, next);
  const grid = node('div', '', 'calendar-days');
  const legend = node('ul', '', 'calendar-legend');
  for (const [phase, label] of Object.entries(phases)) {
    const item = node('li', label);
    item.dataset.phase = phase;
    legend.append(item);
  }
  const seriesLegend = node('ul', '', 'calendar-legend calendar-series-legend');
  seriesLegend.setAttribute('aria-label', 'Serier i månaden');
  panel.append(controls, grid, legend, seriesLegend);

  const today = stockholmTime(new Date()).slice(0, 10);
  let month = today.slice(0, 7);
  let selected = '';
  let navigated = false;
  let counts = new Map();
  let seriesByDay = new Map();
  let firstMonth;
  let lastMonth;

  function move(amount) {
    navigated = true;
    const [year, current] = month.split('-').map(Number);
    month = new Date(Date.UTC(year, current - 1 + amount, 1)).toISOString().slice(0, 7);
    render();
    if (amount < 0 && previous.disabled) next.focus();
    if (amount > 0 && next.disabled) previous.focus();
  }
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));

  function render() {
    const [year, current] = month.split('-').map(Number);
    const first = new Date(Date.UTC(year, current - 1, 1));
    const last = new Date(Date.UTC(year, current, 0)).getUTCDate();
    const offset = (first.getUTCDay() + 6) % 7;
    const focusedDay = grid.contains(document.activeElement) ? document.activeElement.dataset.day : undefined;
    heading.textContent = monthName.format(first);
    heading.setAttribute('aria-label', `Visa alla händelser i ${heading.textContent}`);
    heading.setAttribute('aria-pressed', String(selected === month));
    heading.disabled = !firstMonth;
    previous.disabled = !firstMonth || month <= firstMonth;
    next.disabled = !lastMonth || month >= lastMonth;
    grid.replaceChildren(...days.map(day => node('span', day, 'calendar-weekday')));
    const seriesInMonth = new Set();
    for (let index = 0; index < offset; index++) grid.append(node('span'));
    for (let number = 1; number <= last; number++) {
      const day = month + '-' + String(number).padStart(2, '0');
      const matches = counts.get(day);
      const leagues = [...(seriesByDay.get(day) ?? [])].sort((a, b) => a.localeCompare(b, 'sv'));
      for (const league of leagues) seriesInMonth.add(league);
      const cell = matches ? button(number) : node('span', number);
      cell.dataset.day = day;
      cell.className = 'calendar-day';
      if (day === today) cell.setAttribute('aria-current', 'date');
      if (cell.tagName === 'BUTTON') {
        const summary = Object.entries(matches ?? {}).map(([phase, count]) => count + ' ' + phases[phase].toLowerCase());
        cell.setAttribute('aria-label', [dateName.format(new Date(day)), ...summary, ...leagues].join(', '));
        applyLeagueBackground(cell, leagues, 'var(--wash)', 45);
        cell.setAttribute('aria-pressed', String(day === selected));
        cell.addEventListener('click', () => onPick(day));
      }
      if (matches) {
        const dots = node('span', '', 'calendar-dots');
        dots.setAttribute('aria-hidden', 'true');
        for (const phase of Object.keys(phases).filter(phase => matches[phase])) {
          const dot = node('i');
          dot.dataset.phase = phase;
          dots.append(dot);
        }
        cell.append(dots);
      }
      grid.append(cell);
      if (focusedDay === day) cell.focus();
    }
    renderLeagueLegend(seriesLegend, seriesInMonth);
  }
  render();

  return {
    panel,
    setRows(rows, { resetMonth = false, seriesForGame = () => [] } = {}) {
      counts = new Map();
      seriesByDay = new Map();
      const now = stockholmTime(new Date());
      for (const game of rows) {
        const day = game[0].slice(0, 10);
        const phase = matchPhase(game, now);
        const matchCounts = counts.get(day) ?? {};
        matchCounts[phase] = (matchCounts[phase] ?? 0) + 1;
        counts.set(day, matchCounts);
        const leagues = seriesByDay.get(day) ?? new Set();
        for (const label of seriesForGame(game) ?? []) if (label) leagues.add(label);
        seriesByDay.set(day, leagues);
      }
      const dates = [...counts.keys()].sort();
      firstMonth = dates[0]?.slice(0, 7);
      lastMonth = dates.at(-1)?.slice(0, 7);
      if (resetMonth) navigated = false;
      if (firstMonth && !selected && (!navigated || month < firstMonth || month > lastMonth)) {
        const current = today.slice(0, 7);
        const activeThisMonth = dates.some(day => day.startsWith(current)
          && (counts.get(day).upcoming || counts.get(day).live || counts.get(day).other || counts.get(day).activity || counts.get(day).cancelled || counts.get(day).postponed));
        const upcoming = !activeThisMonth && dates.find(day =>
          day.slice(0, 7) > current && (counts.get(day).upcoming || counts.get(day).activity));
        month = upcoming ? upcoming.slice(0, 7)
          : current < firstMonth ? firstMonth : current > lastMonth ? lastMonth : current;
      }
      render();
    },
    select(period) {
      selected = period;
      if (period) {
        month = period.slice(0, 7);
        navigated = true;
      }
      render();
    }
  };
}
