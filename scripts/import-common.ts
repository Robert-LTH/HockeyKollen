import { writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { decodeHTML } from 'entities'

export const dist = join(import.meta.dirname, '..', 'dist')
export type Player<T = string> = [string, string, string, string, string, T]
export const clean = (s: string) => decodeHTML(s.replace(/<[^>]+>/g, '')).trim().replace(/\s+/g, ' ')
export const displayName = (name: string) => name.replace(/^(.+?), (.*)$/, '$2 $1')

export async function writeJson(path: string, value: unknown) {
  const temp = path + '.' + process.pid + '.tmp'
  await writeFile(temp, JSON.stringify(value))
  await rename(temp, path)
}

export async function download(request: (options: RequestInit) => Promise<Response>, history = false) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await request({ signal: AbortSignal.timeout(history ? 15000 : 20000) })
      if (!response.ok) {
        await response.body?.cancel()
        if (history && response.status === 404) return ''
        throw new Error('HTTP ' + response.status)
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer())
    } catch (error) {
      if (attempt === 3) throw error
      await sleep(attempt * 1000)
    }
  }
}

export async function pool<T, R>(items: T[], task: (item: T, index: number) => Promise<R>, limit = 5) {
  const results: R[] = []
  const pending = items.entries()
  async function worker() {
    for (const [i, item] of pending) results[i] = await task(item, i)
  }
  await Promise.all(Array.from({ length: Math.min(items.length, limit) }, worker))
  return results
}

export function compare(a: string[], b: string[]) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

export function sortedUnique<Row extends string[]>(rows: Row[]) {
  return rows.sort(compare).filter((row, i) => !i || compare(rows[i - 1], row))
}

export function roster(page: string, id: string, history = false) {
  const title = page.match(/<h1>(.*?)<\/h1>/s)
  if (!title && !history) throw new Error('Missing roster heading for ' + id)
  const players: Player[] = []
  if (!title) return players
  const league = clean(title[1])
  const sections = page.split(/<a id="([^"]+)">\s*<\/a><table class="tblBorderNoPad table table-borderless">/)
  for (let i = 1; i < sections.length; i += 2) {
    const table = sections[i + 1].split('</table>', 1)[0]
    const team = table.match(/<th[^>]*class="tdTitle[^"]*">(.*?)<\/th>/s)
    if (!team) continue
    const club = clean(team[1])
    const path = '/Teams/Info/TeamRoster/' + id + '#' + sections[i]
    const row = /<strong>([^<>]+)<\/strong><\/td><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td>/g
    for (const [, name, date, position] of table.matchAll(row)) {
      const birth = clean(date)
      players.push([displayName(clean(name)), club, league, clean(position), path,
        /^\d{4}-\d{2}-\d{2}$/.test(birth) ? birth : history ? '' : club])
    }
  }
  return players
}
