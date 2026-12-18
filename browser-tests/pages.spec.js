import { test, expect } from 'playwright/test';

test('production bundle works below the GitHub Pages project path', async ({ page }) => {
  const localRootRequests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.hostname === '127.0.0.1' && !url.pathname.startsWith('/HockeyKollen/')) {
      localRootRequests.push(url.pathname);
    }
  });
  const result = await page.goto('/HockeyKollen/');
  expect(result.ok()).toBe(true);
  await page.locator('#query').fill('Testköping');
  await expect(page.locator('#results')).toContainText('Testköpings HF');

  const assets = await page.evaluate(async () => {
    const manifestLink = document.querySelector('link[rel=manifest]');
    const stylesheet = document.querySelector('link[rel=stylesheet]');
    const manifestResponse = await fetch(manifestLink.href);
    const manifest = await manifestResponse.json();
    return {
      manifestOk: manifestResponse.ok,
      manifestPath: new URL(manifestLink.href).pathname,
      startPath: new URL(manifest.start_url, manifestLink.href).pathname,
      scopePath: new URL(manifest.scope, manifestLink.href).pathname,
      stylePath: new URL(stylesheet.href).pathname
    };
  });
  expect(assets).toEqual({
    manifestOk: true,
    manifestPath: '/HockeyKollen/manifest.webmanifest',
    startPath: '/HockeyKollen/',
    scopePath: '/HockeyKollen/',
    stylePath: '/HockeyKollen/style.css'
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(scope).pathname).toBe('/HockeyKollen/');
  expect(localRootRequests).toEqual([]);
});
