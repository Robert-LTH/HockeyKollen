import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refresh } from '../scripts/refresh.ts'
import { download } from '../scripts/import-common.ts'

test('first start builds only the index and full refresh also writes series data', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hk-refresh-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const read = async file => JSON.parse(await readFile(join(dir, file), 'utf8'))
  const clubs = Array.from({ length: 100 }, (_, i) =>
    '<option value="/District/Test/Club' + i + '/ScheduleAndResults/Overview/1">Club ' + i + '</option>')
  const players = Array.from({ length: 500 }, (_, i) =>
    '<td><strong>Test, Åke' + i + '</strong></td><td>2000-01-01</td><td>F</td>')
  const pages = {
    '/': '<a href="/District/Test">Test</a>',
    '/District/Test': clubs.join('') + '<figure><img src="https://blob.api.swehockey.net/blob/test.png"><figcaption>A &amp; B</figcaption></figure>',
  }
  const get = t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname
    if (path in pages) return new Response(pages[path])
    if (path.startsWith('/District/')) return new Response(path)
    if (path.startsWith('/Teams/Info/TeamRoster/')) return new Response(
      '<h1>U16</h1><a id="T"></a><table class="tblBorderNoPad table table-borderless"><th class="tdTitle">Club 0</th>' +
      players.join('') + '</table><a href="/ScheduleAndResults/Live/2">Next</a>')
    if (path.includes('/Schedule/')) return new Response(
      '<div id="groupStandingResultContent"><tr><td class="other"><a class="dateLink">2026-10-10 12:00</a></td>' +
      '<td>A - B</td><td><a href="/Game/Events/123">1 - 0</a></td><td>Hall</td></tr></div>')
    if (path.includes('/Standings/')) return new Response(
      '<table class="tblContent"><h2>Standings</h2><tr><th>RK</th><th>Team</th><th>GP</th></tr>' +
      '<tr><td>1</td><td>A</td><td>2</td></tr></table>')
    return new Response('<a id="T"></a><table class="tblBorderNoPad"><table class="tblContent">' +
      '<tr><th>Name</th><th>GP</th></tr><tr><td>Test, Åke</td><td>3</td></tr></table></table>')
  })
  await refresh(dir, true)
  assert.deepEqual(await readdir(dir), ['index-data.json'])
  const index = await read('index-data.json')
  assert.equal(index.players.length, 1000)
  assert.equal(index.players[0][5], index.players[1][5])
  assert.ok(!JSON.stringify(index).includes('2000-01-01'))
  const requests = get.mock.callCount()
  await refresh(dir, true)
  assert.equal(get.mock.callCount(), requests)
  await refresh(dir)
  assert.equal((await read('club-logos.json'))[0][0], 'A & B')
  assert.deepEqual(await read('matches/1.json'), [['2026-10-10 12:00', 'A - B', '1 - 0', 'Hall', '/Game/Events/123']])
  assert.deepEqual((await read('standings/1.json'))[0].rows, [['1', 'A', '2']])
  assert.deepEqual(await read('player-stats/2.json'), { T: { 'Åke Test': { GP: '3' } } })
  pages['/'] = ''
  await assert.rejects(refresh(dir), /incomplete index/)
  assert.deepEqual(await read('index-data.json'), index)
})

test('temporary failures are retried and missing archive pages are empty', async () => {
  let count = 0
  assert.equal(await download(async () => ++count === 1 ? new Response(null, { status: 503 }) : new Response('Åmål')), 'Åmål')
  assert.equal(count, 2)
  assert.equal(await download(async () => new Response(null, { status: 404 }), true), '')
})
