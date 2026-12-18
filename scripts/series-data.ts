import { mkdir, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { client } from '../src/swehockey.generated.ts'
import { clean, compare, displayName, download, pool, writeJson } from './import-common.ts'

const rows = (page: string) => page.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gs)
const tables = (page: string) => page.matchAll(/<table class="tblContent"[^>]*>(.*?)<\/table>/gs)

export function schedule(page: string) {
  const body = page.split('id="groupStandingResultContent"')[1]?.split('</section>')[0] ?? ''
  const games: string[][] = []
  let day = ''
  for (const [, row] of rows(body)) {
    const cells = Array.from(row.matchAll(/<td\b[^>]*?(?:\/>|>(.*?)<\/td>)/gs), m => m[1] ?? '')
    const i = cells.findIndex(c => c.includes('class="dateLink"'))
    if (i < 0 || cells.length < i + 4) continue
    const [clock, teams, score] = cells.slice(i, i + 3).map(clean)
    day = cells.slice(0, i + 1).map(clean).join(' ').match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? day
    if (!day || !teams.includes(' - ')) continue
    const time = clock.match(/\d{2}:\d{2}/)?.[0]
    const path = cells[i + 2].match(/\/Game\/Events\/\d+/)?.[0] ?? ''
    games.push([time ? day + ' ' + time : day, teams, score, clean(cells.at(-1)!), path])
  }
  return games.sort(compare)
}

export function standings(page: string) {
  const groups = []
  for (const [, table] of tables(page)) {
    const title = clean(table.match(/<h2[^>]*>(.*?)<\/h2>/s)?.[1] ?? '')
    if (!title.startsWith('Standings')) continue
    let headers: string[] = []
    const records = []
    for (const [, row] of rows(table)) {
      const cells = [...row.matchAll(/<(th|td)\b([^>]*?)>(.*?)<\/\1>/gs)].filter(m => !m[2].includes('d-sm-none'))
      const values = cells.map(m => clean(m[3]))
      if (values.length < 3) continue
      if (values[0] === 'RK' && values.includes('Team')) headers = values
      else if (cells[0][1] === 'td' && values.length === headers.length) records.push(values)
    }
    if (records.length) groups.push({ title, headers, rows: records })
  }
  return groups
}

const fields = new Set('GP G A TP PIM GWG PPG SHG GPI MIP GA SVS SOG SVS% GAA SO'.split(' '))

export function statistics(page: string) {
  const teams = page.split(/<a id="([^"]+)">\s*<\/a><table class="tblBorderNoPad"/)
  const result = new Map()
  for (let i = 1; i < teams.length; i += 2) {
    const records = new Map<string, Record<string, string>>()
    for (const [, table] of tables(teams[i + 1])) {
      let headers: string[] = []
      for (const [, row] of rows(table)) {
        const labels = Array.from(row.matchAll(/<th\b[^>]*>(.*?)<\/th>/gs), m => clean(m[1]))
        if (labels.includes('Name')) { headers = labels; continue }
        const cells = Array.from(row.matchAll(/<td\b[^>]*>(.*?)<\/td>/gs), m => clean(m[1]))
        if (cells.length !== headers.length) continue
        const raw = cells[headers.indexOf('Name')]
        if (!raw?.includes(', ')) continue
        const name = displayName(raw)
        const record = records.get(name) ?? {}
        headers.forEach((key, j) => { if (fields.has(key) && cells[j]) record[key] = cells[j] })
        records.set(name, record)
      }
    }
    if (records.size) result.set(clean(teams[i]), Object.fromEntries(records))
  }
  return Object.fromEntries(result)
}

export async function refreshSeries(dir: string, ids: string[]) {
  for (const [folder, get, parse] of [
    ['matches', client.getSchedule, schedule],
    ['standings', client.getStandings, standings],
    ['player-stats', client.getPlayersByTeam, statistics],
  ] as const) {
    const data = await pool(ids, async id => parse(await download(options => get(id, options))))
    const counts = data.map(item => Object.keys(item).length)
    if (!counts.some(Boolean)) throw new Error('No data parsed for ' + folder)
    const target = join(dir, folder)
    await mkdir(target, { recursive: true })
    await pool(data, async (value, i) => writeJson(join(target, ids[i] + '.json'), value))
    const keep = new Set(ids.map(id => id + '.json'))
    for (const file of await readdir(target)) {
      if (file.endsWith('.json') && !keep.has(file)) await unlink(join(target, file))
    }
    console.log(folder, folder === 'player-stats' ? counts.filter(Boolean).length : counts.reduce((a, b) => a + b))
  }
}
