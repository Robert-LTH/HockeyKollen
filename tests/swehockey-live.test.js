import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLiveScores, formatLivePhase, readLivePhase } from '../dist/swehockey-matches.js';

test('displays the exact reported clock and the reported period, with no conversion', () => {
  for (const [phase, label] of [
    ['2nd period - 07:04', 'Period 2 · 07:04'],
    ['P3 45:03', 'Period 3 · 45:03'],
    ['Period 1 0:00', 'Period 1 · 0:00'],
    ['Intermission after 2nd period', 'Periodpaus · Period 2'],
    ['2nd period ended', 'Periodpaus · Period 2'],
    ['Overtime 02:27', 'Förlängning · 02:27'],
    ['GWS', 'Straffar'],
    ['Period 1', 'Period 1'],
    ['Period 2 12:99', 'Period 2'],
    ['In progress', 'Pågår']
  ]) assert.equal(formatLivePhase(readLivePhase(phase)), label);
});

test('does not present a scheduled start, final score or cancelled game as a game clock', () => {
  for (const phase of ['Scheduled 18:30', 'Not started', 'Final 60:00', 'Game ended', 'Cancelled 18:30']) {
    assert.equal(readLivePhase(phase, 'Games in progress'), null);
  }
  assert.equal(readLivePhase('18:30', 'Live'), null);
  assert.equal(formatLivePhase(readLivePhase('08:01', 'Games in progress')), 'Pågår · 08:01');
  assert.equal(readLivePhase('18:30', 'Upcoming games'), null);
});

function livePage(...games) {
  const node = textContent => ({ textContent });
  return { querySelectorAll: () => games.map(([pairing, id, score, phase]) => ({
    querySelector: key => key === '.Result' ? {
      querySelector: () => node(score),
      querySelectorAll: () => [{ getAttribute: () => '/Game/Events/' + id }]
    } : node(phase),
    querySelectorAll: () => pairing.split(' - ').map(node),
    closest: () => ({ querySelector: () => node('Games in progress') })
  })) };
}

test('joins the clock to the official game ID, never a second match of the same teams', () => {
  const today = '2026-12-13';
  const a = [today + ' 10:00', 'A - B', '1 - 0', 'Hallen', '/Game/Events/111'];
  const b = [today + ' 14:00', 'A - B', '', 'Hallen', '/Game/Events/222', { sourceId: 'ref' }];
  const c = ['2026-12-14 14:00', 'A - B', '', 'Hallen', ''];
  const rows = applyLiveScores([a, b, c], livePage(['A - B', 222, '2 - 0', 'P2 08:42']), today);
  assert.equal(rows[0], a);
  assert.equal(rows[2], c);
  assert.equal(rows[1][2], '2 - 0');
  assert.equal(rows[1][5].sourceId, 'ref');
  assert.equal(formatLivePhase(rows[1][5]), 'Period 2 · 08:42');
  const unknown = b.with(4, '');
  assert.equal(applyLiveScores([a, unknown], livePage(['A - B', 222, '2 - 0', 'P2 08:42']), today)[1], unknown);
  assert.equal(applyLiveScores([unknown], livePage(['A - B', 222, '2 - 0', 'P2 08:42']), today)[0][4], b[4]);
});
