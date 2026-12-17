const key = value => String(value ?? '').normalize('NFC').toLocaleLowerCase('sv-SE')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const minutes = value => Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16));

export function matchingGame(activity, localDate, team, matches) {
  if (activity.type !== 'match' || activity.allDay) return;
  const teamName = key(team.clubName);
  const pairing = activity.pairing?.map(key);
  const opponent = key(activity.opponent) || pairing?.find(name => name !== teamName);
  if (!opponent || (pairing && !pairing.includes(teamName))) return;

  const candidates = matches.filter(({ game, id, side }) => {
    const [date, matchup, , arena] = game;
    if (date.slice(0, 10) !== localDate.slice(0, 10)) return false;
    const [home, away] = matchup.split(' - ').map(key);
    const matchingTeam = side === 'Hemma' ? home : away;
    const otherTeam = side === 'Hemma' ? away : home;
    if (matchingTeam !== teamName || otherTeam !== opponent) return false;
    // The series roster is the identity check, since clubs can field several teams on a day.
    if (!team.entries.some(entry => entry.path.match(/\/(\d+)#/)?.[1] === id)) return false;
    const sameTime = date.length > 10 && Math.abs(minutes(date) - minutes(localDate)) <= 20;
    const sameArena = activity.location && key(activity.location) === key(arena);
    return 80 + (sameTime ? 15 : 0) + (sameArena ? 5 : 0) >= 90;
  });
  if (candidates.length === 1) return candidates[0];
}

