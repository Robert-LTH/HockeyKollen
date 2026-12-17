import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const root = resolve('build');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/index-data.json') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({
        updated: '2026-12-12', clubs: [['Jonstorps IF IshF', 'Skåne', '']],
        players: [['Test, Robin', 'Jonstorps IF IshF', 'U16', 'F', '/Teams/Info/TeamRoster/21603#JON']]
      }));
      return;
    }
    if (pathname === '/data/calendars/jonstorps-if-2011.json') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ syncedAt: '2026-12-12T12:00Z', events: [] }));
      return;
    }
    const file = resolve(root, '.' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep)) throw new Error('Outside the static directory');
    const entry = await stat(file);
    if (!entry.isFile()) throw new Error('Not a file');
    response.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Content-Length': entry.size
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
}).listen(8765, '127.0.0.1');

