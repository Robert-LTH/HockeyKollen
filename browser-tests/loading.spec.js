import { test, expect } from 'playwright/test';

test('loading is visible during startup and overlapping foreground requests, but disappears after failures', async ({ page }) => {
  let serveIndex;
  const indexGate = new Promise(resolve => { serveIndex = resolve; });
  await page.route('**/index-data.json', async route => {
    await indexGate;
    await route.fulfill({ json: { clubs: [], players: [], updated: '2026-12-18' } });
  });
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.testRequests = {};
    window.fetch = (input, options) => {
      const url = new URL(String(input), location.href);
      if (url.hostname === 'stats.swehockey.se' && url.pathname.includes('/Game/')) {
        return new Promise((resolve, reject) => {
          window.testRequests[url.pathname] = { resolve, reject };
        });
      }
      return original(input, options);
    };
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const indicator = page.locator('#request-loading');
  await expect(indicator).toBeVisible();
  await expect(indicator).toContainText('Hämtar uppgifter');
  serveIndex();
  await expect(indicator).toBeHidden();

  // Exercise the real match-details UI with two overlapping selected tabs.
  await page.evaluate(async () => {
    const { matchDetails } = await import('/match-details.js');
    document.body.append(matchDetails('/Game/Events/123'));
  });
  await page.getByText('Matchdetaljer', { exact: true }).click();
  await expect(indicator).toBeVisible();
  await page.getByRole('button', { name: 'Händelser', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Object.keys(window.testRequests).length)).toBe(2);

  const active = await page.evaluate(() => {
    const keys = Object.keys(window.testRequests);
    window.testRequests[keys[0]].resolve(new Response('<p>Old data</p>'));
    return keys[1];
  });
  await expect(indicator).toBeVisible();
  await page.evaluate(path => window.testRequests[path].reject(new Error('Offline')), active);
  await expect(indicator).toBeHidden();
  await expect(page.locator('.match-details')).toContainText('Uppgifterna kunde inte laddas');
  await expect(page.locator('.match-details')).not.toContainText('Old data');
});
