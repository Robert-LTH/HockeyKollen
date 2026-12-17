import { stockholmTime } from './calendar.js';

const endpoint = 'https://api.livearenasports.com/broadcast/';
export const hockeyTv = 'https://www.svenskhockey.tv/sv';
const watchPage = hockeyTv + '/game/';
const lookups = new Map();

function teamKey(name = '') {
  return name.normalize('NFC').toLocaleLowerCase('sv').replace(/[^\p{L}\p{N}]+/gu, '');
}

async function search(parameters) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams(parameters);
  const response = await fetch(url, {
    credentials: 'omit',
    headers: { 'site-id': 'SIF' },
    signal: AbortSignal.timeout(7000)
  });
  if (!response.ok) throw new Error('TV search unavailable');
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Invalid TV search response');
  return rows;
}

function playable(row) {
  return row.siteId === 'SIF' && !row.cancelled && /^[a-f0-9]{24}$/i.test(row.id);
}

async function resolveBroadcast([date, pairing, , , path]) {
  const matchId = path?.match(/^\/Game\/Events\/(\d+)$/)?.[1];
  if (matchId) {
    const rows = await search({ 'external-broadcast-id': matchId }).catch(() => []);
    const match = rows.find(row => playable(row) && String(row.extId) === matchId);
    if (match) return watchPage + match.id;
  }

  const [home, away] = pairing.replace(/\s+(?:postponed|cancelled|canceled)$/i, '').split(' - ', 2);
  const day = date.slice(0, 10);
  const midnight = Date.parse(day + 'T00:00:00Z');
  if (!home || !away || !Number.isFinite(midnight)) return null;
  const timed = date.length > 10 && !date.endsWith(' 00:00');
  const rows = await search({
    name: home, 'page-size': '36',
    'start-from': new Date(midnight - 2 * 3600000).toISOString(),
    'start-to': new Date(midnight + 24 * 3600000).toISOString()
  });
  const matches = rows.filter(row => {
    if (!playable(row) || (matchId && row.extId && String(row.extId) !== matchId)
      || !row.start || !Number.isFinite(Date.parse(row.start))) return false;
    return stockholmTime(new Date(row.start)).slice(0, 10) === day
      && teamKey(row.homeTeam?.teamName || row.homeTeam?.name) === teamKey(home)
      && teamKey(row.awayTeam?.teamName || row.awayTeam?.name) === teamKey(away);
  });
  if (rows.length >= 36) return null;
  if (matches.length === 1) return watchPage + matches[0].id;
  const exact = timed ? matches.filter(row => stockholmTime(new Date(row.start)) === date) : [];
  return exact.length === 1 ? watchPage + exact[0].id : null;
}

export function findBroadcast(game) {
  const key = JSON.stringify([game[4], game[0], game[1]]);
  if (!lookups.has(key)) {
    lookups.set(key, resolveBroadcast(game).then(result => {
      if (!result) lookups.delete(key);
      return result;
    }).catch(error => {
      lookups.delete(key);
      throw error;
    }));
  }
  return lookups.get(key);
}
