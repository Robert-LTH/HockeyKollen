import { test, expect } from 'playwright/test';

test('search filters, favorites and palette survive the relevant interactions', async ({ page }) => {
  await page.goto('/?player=Robin');
  const results = page.locator('#results');
  await expect(page.locator('[data-filter=players]')).toHaveAttribute('aria-pressed', 'true');
  await expect(results).toContainText('Test, Robin');
  const favorite = results.getByRole('button', { name: 'Favorit · Test, Robin' });
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#query').fill('Jonstorp');
  await page.locator('[data-filter=clubs]').click();
  await expect(results.locator('li')).toHaveCount(1);
  await expect(results).toContainText('Klubb');
  await page.locator('#settings-menu > summary').click();
  await page.locator('#theme-mode').selectOption('light');
  await page.locator('#theme-palette').selectOption('ember');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  await expect(page.locator('#theme-palette')).toHaveValue('ember');
  await page.locator('#favorite-results .favorite-toggle').press('Enter');
  await expect(page.locator('#favorites')).toBeHidden();
  await expect(page.locator('#query')).toBeFocused();
  await expect(favorite).toHaveAttribute('aria-pressed', 'false');
});

test('paging puts focus on the first additional result', async ({ page }) => {
  await page.route('**/index-data.json', route => route.fulfill({ json: {
    updated: '2026-12-12', players: [],
    clubs: Array.from({ length: 31 }, (_, i) => ['Exempel ' + i, 'Skåne', ''])
  } }));
  await page.goto('/');
  await page.locator('#query').fill('Exempel');
  await page.locator('#more').press('Enter');
  await expect(page.locator('#results summary').nth(30)).toBeFocused();
  await expect(page.locator('#more')).toBeHidden();
});
