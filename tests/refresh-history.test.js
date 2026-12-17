import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refreshHistory } from '../scripts/refresh-history.ts'

test('history matches unique identities, counts gaps and retains archive-only IDs across seasons', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hk-history-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const index = JSON.stringify({ players: [
    ['Alex Test', 'A', 'U16', 'F', '/Teams/Info/TeamRoster/1#A', 42],
    ['Sam Test', 'A', 'U16', 'F', '/Teams/Info/TeamRoster/1#A', 43],
    ['Sam Test', 'A', 'U16', 'F', '/Teams/Info/TeamRoster/1#A', 44],
  ] })
  await writeFile(join(dir, 'index-data.json'), index)
  let days = 0
  const get = t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname
    if (path.startsWith('/GamesByDate/')) {
      days++
      const day = path.split('/')[2]
      if (day.endsWith('-07-02')) return new Response('unavailable')
      return new Response('<input id="tbDate" value="' + day + '"><table class="tblContent">' +
        '<td colspan="5"><a href="/ScheduleAndResults/Overview/2"></a></td>' +
        '<td colspan="5"><a href="/ScheduleAndResults/Live/3"></a></td></table>')
    }
    if (path.endsWith('/3')) return new Response(null, { status: 404 })
    return new Response('<h1>U16</h1><a id="A"></a><table class="tblBorderNoPad table table-borderless">' +
      '<th class="tdTitle">A</th><td><strong>Test, Alex</strong></td><td>2000-01-01</td><td>F</td>' +
      '<td><strong>Test, Sam</strong></td><td>2000-01-02</td><td>D</td>' +
      '<td><strong>Test, Kim</strong></td><td></td><td>F</td></table>')
  })
  await refreshHistory([2023, 2024, 2024], dir)
  assert.equal(days, 731)
  const read = async year => JSON.parse(await readFile(join(dir, 'player-history', year + '.json'), 'utf8'))
  assert.deepEqual(await read('seasons'), [2023, 2024])
  const data = await read(2024)
  assert.deepEqual(data, await read(2023))
  assert.equal(data.currentDigest, createHash('sha256').update(index).digest('hex'))
  assert.equal(data.missingDays, 1)
  assert.equal(data.missingRosters, 1)
  assert.deepEqual(data.rosters, [['A', 'U16', '/Teams/Info/TeamRoster/2#A']])
  assert.deepEqual(data.players[0], ['Alex Test', 42, [0]])
  for (const [, id] of data.players.slice(1)) assert.match(id, /^h[0-9a-f]{12}-\d+$/)
  assert.notEqual(data.players[1][1], data.players[2][1])
  assert.ok(!JSON.stringify(data).includes('2000-'))
  assert.equal(get.mock.callCount(), days + 5)
})
