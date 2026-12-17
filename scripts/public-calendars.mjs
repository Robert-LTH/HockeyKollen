import { readFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { readText, requestOptions } from '../dist/calendar/providers.js';

export const registry = JSON.parse(await readFile(new URL('../dist/data/team-calendars.json', import.meta.url)));
export const output = new URL('../dist/data/calendars/', import.meta.url);
export const verified = registry.teams.flatMap(team => team.calendars
  .filter(source => source.visibility === 'public' && source.verificationStatus === 'verified')
  .map(source => ({ ...source, team })));

export function publicUrl(value) {
  const url = new URL(value);
  // Public job destinations require an explicitly reviewed host AND path shape.
  const allowed = {
    'cal.laget.se': /^\/[a-z\d_-]+\.ics$/i,
    'www.laget.se': /^\/[a-z\d_-]+(?:\/Event\/Month)?\/?$/i
  };
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash
      || !Object.hasOwn(allowed, url.hostname) || !allowed[url.hostname].test(url.pathname)) {
    throw new Error('Public calendar destination is outside the allowlist.');
  }
  return url;
}

export async function fetchPublic(value, headers = {}) {
  const url = publicUrl(value);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { ...requestOptions(), headers, redirect: 'manual' });
      if (response.status === 304) return { response };
      if (response.status >= 300 && response.status < 400) throw new Error('Redirect rejected');
      return { response, text: await readText(response) };
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 750 * 2 ** attempt));
    }
  }
}

export function snapshotFile(name) {
  if (!/^[a-z0-9-]+\.json$/.test(name) || name === 'index.json') throw new Error('Invalid snapshot name.');
  return new URL(name, output);
}

export async function writeJson(file, data) {
  await mkdir(output, { recursive: true });
  const temp = new URL(file.href + '.tmp');
  await writeFile(temp, JSON.stringify(data) + '\n');
  await rename(temp, file);
}

