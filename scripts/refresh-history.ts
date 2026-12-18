import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { caseFold } from 'unicode-case-folding'
import { client } from '../src/swehockey.generated.ts'
import { compare, dist, download, pool, roster, sortedUnique, writeJson, type Player } from './import-common.ts'

function seasonDays(year: number) {
  const days = []
  const date = new Date(0)
  date.setUTCFullYear(year, 6, 1)
  const end = new Date(date)
  end.setUTCFullYear(year + 1)
  while (date < end) {
    days.push(date.toISOString().slice(0, 10))
    date.setUTCDate(date.getUTCDate() + 1)
  }
  return days
}

async function groupsOn(day: string) {
  const page = await download(options => client.getGamesByDate(day, options), true)
  if (page.match(/id="tbDate"[^>]*value="([^"]+)"/)?.[1] !== day) throw new Error('Wrong archive date')
  const content = page.split('class="tblContent"')[1]?.split('</table>')[0] ?? ''
  const link = /<td\b[^>]*\bcolspan="5"[^>]*>\s*<a href="\/ScheduleAndResults\/(?:Overview|Schedule|Live)\/(\d+)">/g
  return Array.from(content.matchAll(link), m => m[1])
}

async function readRoster(id: string) {
  return roster(await download(options => client.getTeamRoster(id, options), true), id, true)
}

async function jobs<T>(items: string[], load: (item: string) => Promise<T[]>) {
  let failed = 0
  const results = await pool(items, async item => {
    try {
      return await load(item)
    } catch (error) {
      console.warn(item, error instanceof Error ? error.message : error)
      failed++
      return []
    }
  }, 10)
  return { results, failed }
}

function add<K, T>(map: Map<K, Set<T>>, key: K, value: T) {
  if (!map.has(key)) map.set(key, new Set())
  map.get(key)!.add(value)
}

const key = (...parts: string[]) => JSON.stringify(parts)

async function currentIdentities(players: Player<number>[]) {
  const ids = new Map<string, Set<number>>()
  const groups = new Set<string>()
  for (const [name,,,, path, id] of players) {
    add(ids, key(caseFold(name), path), id)
    groups.add(path.split('#')[0].split('/').at(-1)!)
  }
  const known = new Map<string, Set<number>>()
  const { results } = await jobs([...groups].sort(), readRoster)
  for (const records of results) {
    for (const [name,,,, path, birthday] of records) {
      if (!birthday) continue
      const folded = caseFold(name)
      for (const id of ids.get(key(folded, path)) ?? []) add(known, key(folded, birthday), id)
    }
  }
  return known
}

type Identity = number | string
type Membership = [string, Identity, number[]]

function pack(records: Player[], identify: (row: Player) => Identity) {
  const rosters = sortedUnique(records.map(([, club, league,, path]) => [club, league, path]))
  const indices = new Map(rosters.map((r, i) => [key(...r), i]))
  const affiliations = new Map<string, Map<Identity, Set<number>>>()
  for (const row of records) {
    const [name, club, league,, path] = row
    if (!affiliations.has(name)) affiliations.set(name, new Map())
    add(affiliations.get(name)!, identify(row), indices.get(key(club, league, path))!)
  }
  const players: Membership[] = []
  for (const [name, people] of affiliations) {
    for (const [id, groups] of people) players.push([name, id, [...groups].sort((a, b) => a - b)])
  }
  players.sort((a, b) => compare([a[0], String(a[1])], [b[0], String(b[1])]))
  return { rosters, players }
}

export async function refreshHistory(years: number[], dir = dist) {
  const current = await readFile(join(dir, 'index-data.json'))
  const currentDigest = createHash('sha256').update(current).digest('hex')
  const known = await currentIdentities(JSON.parse(current.toString()).players)
  const batch = randomUUID().replaceAll('-', '').slice(0, 12)
  const archived = new Map<string, string>()
  function identify([name, club,,,, birthday]: Player) {
    const folded = caseFold(name)
    const matches = birthday ? known.get(key(folded, birthday)) : undefined
    if (matches?.size === 1) return [...matches][0]
    const fallback = birthday ? key(folded, birthday) : key(folded, '', caseFold(club))
    if (!archived.has(fallback)) archived.set(fallback, 'h' + batch + '-' + (archived.size + 1))
    return archived.get(fallback)!
  }

  const history = join(dir, 'player-history')
  await mkdir(history, { recursive: true })
  for (const year of [...new Set(years)].sort((a, b) => b - a)) {
    const days = seasonDays(year)
    const dates = await jobs(days, groupsOn)
    const groups = [...new Set(dates.results.flat())].sort()
    console.log(year, groups.length, 'scheduled groups across', days.length, 'dates')
    if (!groups.length) continue
    const { results } = await jobs(groups, readRoster)
    const records = results.flat()
    if (!records.length) continue
    const missingRosters = results.filter(rows => !rows.length).length
    await writeJson(join(history, year + '.json'), {
      currentDigest, missingDays: dates.failed, missingRosters, ...pack(records, identify),
    })
    console.log(year, records.length, 'entries,', dates.failed, 'unavailable dates,', missingRosters, 'missing rosters')
  }
  const available = (await readdir(history)).filter(f => /^\d+\.json$/.test(f))
    .map(f => Number.parseInt(f)).sort((a, b) => a - b)
  if (available.length) await writeJson(join(history, 'seasons.json'), available)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const help = 'npm run refresh:history -- 2024 2025  (ange första året för varje säsong)'
  if (args.includes('--help') || args.includes('-h')) console.log(help)
  else if (!args.length || args.some(arg => !/^\d+$/.test(arg) || +arg < 1 || +arg >= 9999)) {
    console.error(help)
    process.exitCode = 2
  } else await refreshHistory(args.map(Number))
}
