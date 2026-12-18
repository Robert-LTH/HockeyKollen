import { statSync } from 'node:fs'
import { join } from 'node:path'
import { caseFold } from 'unicode-case-folding'
import { client, fetchPage } from '../src/swehockey.generated.ts'
import { clean, dist, download, pool, roster, sortedUnique, writeJson, type Player } from './import-common.ts'
import { refreshSeries } from './series-data.ts'

type Club = [string, string, string]
const linked = (page: string) => Array.from(
  page.matchAll(/href="\/ScheduleAndResults\/(?:Overview|Live)\/(\d+)"/g), m => m[1])

async function district([path, name]: string[]) {
  const page = await download(options => fetchPage(path, options))
  const clubs: Club[] = []
  const logos: Club[] = []
  const link = /<option[^>]* value="([^"]+\/ScheduleAndResults\/Overview\/\d+)">([^<]+)<\/option>/g
  for (const [, url, title] of page.matchAll(link)) {
    if (url.startsWith(path + '/') && url.split('/').length === 7) clubs.push([clean(title), name, url])
  }
  for (const [, figure] of page.matchAll(/<figure\b[^>]*>(.*?)<\/figure>/gs)) {
    const image = figure.match(/<img\b[^>]*\bsrc="(https:\/\/blob\.api\.swehockey\.net\/blob\/[^"/]+)"/)
    const title = figure.match(/<figcaption\b[^>]*>(.*?)<\/figcaption>/s)
    if (image && title) logos.push([clean(title[1]), name, image[1]])
  }
  return { clubs, logos }
}

async function clubSeries([,, path]: Club) {
  const prefix = path.split('/ScheduleAndResults/')[0]
  const page = await download(options => fetchPage(path, options))
  return page.split(prefix + '/ScheduleAndResults/').slice(1)
    .flatMap(part => part.match(/^(?:Overview|Live)\/(\d+)/)?.[1] ?? [])
}

export async function collectPlayers(series: Set<string>) {
  const records: Player[] = []
  let pending = [...series]
  while (pending.length) {
    const batches = await pool(pending.sort(), async id => {
      const page = await download(options => client.getTeamRoster(id, options))
      return { players: roster(page, id), related: linked(page) }
    })
    pending = []
    for (const { players, related } of batches) {
      for (const player of players) records.push(player)
      for (const id of related) {
        if (series.has(id)) continue
        pending.push(id)
        series.add(id)
      }
    }
  }
  const identities = new Map<string, number>()
  return sortedUnique(records).map(([name, club, league, position, path, identity]): Player<number> => {
    const key = JSON.stringify([caseFold(name), identity])
    if (!identities.has(key)) identities.set(key, identities.size + 1)
    return [name, club, league, position, path, identities.get(key)!]
  })
}

export async function refresh(dir = dist, ensure = false) {
  const index = join(dir, 'index-data.json')
  if (ensure) {
    if (statSync(index, { throwIfNoEntry: false })?.isFile()) return
    console.log('Hämtar sökregistret från Swehockey. Första starten kan ta flera minuter.')
  }
  const home = await download(client.getHome)
  const districts = sortedUnique(Array.from(home.matchAll(/href="(\/District\/[^"/]+)">([^<]+)<\/a>/g),
    m => [m[1], clean(m[2])]))
  const results = await pool(districts, district)
  const clubs = sortedUnique(results.flatMap(result => result.clubs))
  const series = new Set(linked(home))
  for (const ids of await pool(clubs, clubSeries)) for (const id of ids) series.add(id)
  const players = await collectPlayers(series)
  if (clubs.length < 100 || players.length < 1000) throw new Error('Unexpected source structure or incomplete index')
  if (!ensure) {
    await writeJson(join(dir, 'club-logos.json'), sortedUnique(results.flatMap(result => result.logos)))
    const ids = players.map(row => row[4].split('#')[0].split('/').at(-1)!)
    await refreshSeries(dir, [...new Set(ids)].sort())
  }
  const updated = new Date().toLocaleDateString('sv-SE')
  await writeJson(index, { updated, clubs, players })
  console.log(clubs.length, 'clubs,', players.length, 'roster entries,', series.size, 'series pages checked')
}

if (import.meta.main) {
  if (process.argv.slice(2).some(arg => arg !== '--ensure')) throw new Error('Usage: refresh.ts [--ensure]')
  await refresh(dist, process.argv.includes('--ensure'))
}
