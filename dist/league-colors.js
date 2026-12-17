import { normalize } from './player-search.js';
import { swehockey } from './swehockey-matches.js';

export function leagueLabel(label, className, fallbackId) {
  const seriesId = label.match(/\(ID (\d+)\)$/)?.[1] ?? fallbackId;
  const link = /^\d+$/.test(seriesId ?? '');
  const node = document.createElement(link ? 'a' : 'span');
  node.textContent = label;
  if (className) node.className = className;
  if (link) {
    node.href = swehockey + '/ScheduleAndResults/Overview/' + seriesId;
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
  }
  return node;
}

const palette = [
  '#377fec', '#f08a2d', '#a84bd1', '#42b65d', '#ec5571', '#1eb4be',
  '#dfbd2c', '#7973ef', '#a5c23d', '#d866b0', '#24a486', '#c86b41'
];
const colorsByLeague = new Map();

export function leagueColor(label) {
  const key = normalize(label);
  if (!colorsByLeague.has(key)) {
    const index = colorsByLeague.size;
    colorsByLeague.set(key, palette[index] ?? `hsl(${(index * 137.508) % 360} 72% 55%)`);
  }
  return `color-mix(in srgb, ${colorsByLeague.get(key)} 77%, var(--series-tint))`;
}

export function applyLeagueBackground(node, leagues, base, strength) {
  const colors = [...leagues].map(league => `color-mix(in srgb, ${leagueColor(league)} ${strength}%, ${base})`);
  if (!colors.length) return;
  const segments = colors.map((color, index) =>
    `${color} ${100 * index / colors.length}% ${100 * (index + 1) / colors.length}%`);
  node.style.setProperty('--league-background', colors.length === 1 ? colors[0] : `linear-gradient(90deg, ${segments.join(', ')})`);
}

export function renderLeagueLegend(list, leagues) {
  const labels = [...leagues].sort((a, b) => a.localeCompare(b, 'sv'));
  list.replaceChildren(...labels.map(league => {
    const item = document.createElement('li');
    item.append(leagueLabel(league));
    item.style.setProperty('--phase', leagueColor(league));
    return item;
  }));
  list.hidden = !labels.length;
}
