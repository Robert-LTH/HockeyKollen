import assert from 'node:assert/strict';
import test from 'node:test';
import { client, fetchPage } from '../dist/swehockey.generated.js';

test('Swehockey links resolve through the generated client with original response bytes', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(Uint8Array.of(0xe5)));
  const signal = AbortSignal.timeout(8000);
  for (const path of ['/', '/District/Skane', '/District/Skane/Team/ScheduleAndResults/Overview/123',
    '/GamesByDate/2026-12-12/ByGroup/null', '/Teams/Info/TeamRoster/123', '/Teams/Info/PlayersByTeam/123',
    ...['Overview', 'Schedule', 'Standings', 'Live'].map(view => '/ScheduleAndResults/' + view + '/123'),
    ...['LineUps', 'Events', 'Reports', 'Reports/OfficialGameReport'].map(view => '/Game/' + view + '/456')]) {
    const response = await fetchPage(path, { signal, cache: 'no-cache', referrerPolicy: 'no-referrer' });
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), Uint8Array.of(0xe5));
    assert.deepEqual(request.mock.calls.at(-1).arguments, ['https://stats.swehockey.se' + path,
      { signal, cache: 'no-cache', referrerPolicy: 'no-referrer', method: 'GET', credentials: 'omit' }]);
  }
  await client.getClubLogo('team.png');
  assert.equal(request.mock.calls.at(-1).arguments[0], 'https://blob.api.swehockey.net/blob/team.png');
});

test('rejects unknown hosts, routes and invalid parameters before fetching', async t => {
  const request = t.mock.method(globalThis, 'fetch', () => {});
  for (const path of ['https://example.org/', '/District/..', '/District/%2F', '/Game/Events/not-an-id']) {
    await assert.rejects(fetchPage(path), TypeError);
  }
  assert.equal(request.mock.callCount(), 0);
});
