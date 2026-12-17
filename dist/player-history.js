import { loadData } from './data-cache.js';
import { normalize } from './player-search.js';

export function indexPlayers(records) {
  const people = new Map();
  for (const [name, team, league, , path, id] of records) {
    const identity = id ?? JSON.stringify([name, team]);
    if (!people.has(identity)) {
      people.set(identity, {
        identity, name, key: normalize(name), type: 'players',
        entries: [], teams: new Set(), searchKeys: new Set()
      });
    }
    const player = people.get(identity);
    player.entries.push({ league, team, path });
    player.teams.add(team);
    player.searchKeys.add(normalize([name, team, league].join(' ')));
  }
  for (const player of people.values()) player.details = [...player.teams].join(' · ');
  return people;
}

const archives = new Map();
let availableSeasons;

export function loadPlayerHistory(season, indexDigest) {
  if (!archives.has(season)) {
    availableSeasons ??= loadData('player-history/seasons.json').catch(error => {
      availableSeasons = undefined;
      throw error;
    });
    const request = availableSeasons.then(async seasons => {
      if (!seasons.includes(season)) return null;
      const archive = await loadData(`player-history/${season}.json`);
      const sameIndex = archive.currentDigest === indexDigest;
      function* records() {
        for (const [name, id, groups] of archive.players) {
          const identity = typeof id === 'number' && !sameIndex ? `a${archive.currentDigest}-${id}` : id;
          for (const index of groups) {
            const [team, league, path] = archive.rosters[index];
            yield [name, team, league, '', path, identity];
          }
        }
      }
      return { people: indexPlayers(records()) };
    }).catch(error => {
      archives.delete(season);
      throw error;
    });
    archives.set(season, request);
  }
  return archives.get(season);
}
