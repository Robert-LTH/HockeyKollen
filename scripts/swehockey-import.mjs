import { createInterface } from 'node:readline';
import { fetchPage } from '../dist/swehockey.generated.js';

// One line per request and response. Never write diagnostics or raw HTML to stdout.
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const { path, timeout } = JSON.parse(line);
    const response = await fetchPage(path, { signal: AbortSignal.timeout(timeout) });
    if (!response.ok) {
      await response.body?.cancel();
      console.log(JSON.stringify({ status: response.status }));
      continue;
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer());
    console.log(JSON.stringify({ status: response.status, text }));
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }));
  }
}
