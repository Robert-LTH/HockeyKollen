import { test, expect } from 'playwright/test';

test('club search, favorites and palette survive the relevant interactions', async ({ page }) => {
  await page.goto('/?player=Robin');
  await page.locator('#query').fill('Testköping');
  const results = page.locator('#results');
  const favorite = results.getByRole('button', { name: 'Favorit · Testköpings HF' });
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#query').fill('Testköping');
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
  await page.locator('#query').fill('Testköping');
  await expect(favorite).toHaveAttribute('aria-pressed', 'false');
});

test('paging puts focus on the first additional result', async ({ page }) => {
  await page.route('**/index-data.json', route => route.fulfill({ json: {
    updated: '2026-12-12', players: [],
    clubs: Array.from({ length: 31 }, (_, i) => ['Exempel ' + i, 'Skåne', ''])
  } }));
  await page.goto('/');
  await page.locator('#query').fill('Exempel');
  await expect(page.locator('#more')).toBeVisible();
  await page.locator('#more').press('Enter');
  await expect(page.locator('#results summary').nth(30)).toBeFocused();
  await expect(page.locator('#more')).toBeHidden();
});

test('select a club, season, team and player without a national player index', async ({ page }) => {
  let indexGate;
  await page.route('**/index-data.json', async route => {
    await indexGate;
    await route.fulfill({ status: 404 });
  });
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    const club = '/District/Test/Example/ScheduleAndResults/Overview/123';
    const pages = {
      '/': '<a href="/District/Test">Test</a>',
      '/District/Test': '<select><option value="' + club + '">Example HC</option></select>',
      [club]: '<h1>Example HC</h1>',
      '/Teams/Info/TeamRoster/124': '<h1>Grupp B</h1><a id="BBB"></a><table class="tblBorderNoPad">' +
        '<tr><th class="tdTitle">Example HC B</th></tr><tr><td>2</td><td><strong>Test, Robin</strong></td><td>2000-01-01</td><td>F</td></tr></table>',
      '/ScheduleAndResults/Schedule/124': '<table id="groupStandingResultContent"><tr><td>' +
        '<span class="dateLink">2026-12-21 12:00</span></td><td>Example HC B - Lag B</td>' +
        '<td></td><td>Ishallen</td></tr></table>',
      '/Teams/Info/TeamRoster/123': '<h1>Grupp A</h1>' +
        '<div id="menuUl"><ul><li><a href="/ScheduleAndResults/Overview/123">2026-27</a><ul>' +
        '<li><a href="/ScheduleAndResults/Overview/123">Grupp A</a></li>' +
        '<li><a href="/ScheduleAndResults/Overview/124">Grupp B</a></li></ul></li>' +
        '<li><a href="/ScheduleAndResults/Overview/100">2025-26</a></li></ul></div>' +
        '<a id="AAA"></a><table class="tblBorderNoPad">' +
        '<tr><th class="tdTitle">Example HC</th></tr><tr><td>1</td><td><strong>Test, Robin</strong></td><td>2000-01-01</td><td>F</td></tr></table>',
      '/Teams/Info/PlayersByTeam/123': '<a id="AAA"></a><table class="tblBorderNoPad"><tr><td><table class="tblContent">' +
        '<tr><th>Name</th><th>GP</th><th>G</th></tr><tr><td>Test, Robin</td><td>2</td><td>3</td></tr></table></td></tr></table>',
      '/Game/LineUps/500': '<table id="groupStandingResultContent"><tr><th class="tdSubTitle"><h3>Example HC</h3></th></tr>' +
        '<tr><td><div class="lineUpPlayer">Robin Test</div></td></tr></table>',
      '/ScheduleAndResults/Schedule/123': '<table id="groupStandingResultContent"><tr><td>' +
        '<span class="dateLink">2026-12-10 12:00</span></td><td>Example HC - Other HC</td>' +
        '<td><a href="/Game/Events/500">2 - 1</a></td><td>Ishallen</td></tr><tr><td>' +
        '<span class="dateLink">2026-12-20 12:00</span></td><td>Example HC - Lag A</td>' +
        '<td></td><td>Ishallen</td></tr></table>',
    };
    pages['/Teams/Info/PlayersByTeam/124'] = pages['/Teams/Info/PlayersByTeam/123'].replace('AAA', 'BBB');
    window.fetch = (input, options) => {
      const url = new URL(String(input), location.href);
      return url.hostname === 'stats.swehockey.se'
        ? Promise.resolve(new Response(
          url.pathname === '/Teams/Info/PlayersByTeam/124' && sessionStorage.getItem('freshStats')
            ? pages[url.pathname].replace('<td>3</td>', '<td>7</td>')
            : url.pathname === '/Teams/Info/TeamRoster/123' && sessionStorage.getItem('changedRoster')
              ? pages[url.pathname].replace('2000-01-01', '2001-01-01') : pages[url.pathname] ?? '',
          { status: pages[url.pathname] ? 200 : 404 }))
        : original(input, options);
    };
  });
  await page.clock.setFixedTime(new Date('2026-12-17T12:00:00Z'));
  await page.goto('/?player=Robin');
  const input = page.getByRole('searchbox', { name: 'Klubb' });
  await input.fill('Robin');
  await expect(page.locator('#status')).toContainText('Inga träffar');
  await page.getByLabel('Säsong', { exact: true }).selectOption('2026');
  await input.fill('Example');
  await page.locator('#results summary').click();
  const calendar = page.locator('#results .club-match-calendar');
  const teams = page.getByLabel('Lag och serie');
  await calendar.locator('summary').first().click();
  await expect(calendar.getByText('Lag A', { exact: true })).toBeVisible();
  await expect(calendar.getByText('Lag B', { exact: true })).toBeVisible();
  await teams.selectOption({ label: 'Example HC · Grupp A' });
  await expect(calendar.getByText('Lag A', { exact: true })).toBeVisible();
  await expect(calendar.getByText('Lag B', { exact: true })).toHaveCount(0);
  await teams.selectOption({ label: 'Alla lag' });
  await expect(calendar.getByText('Lag A', { exact: true })).toBeVisible();
  await expect(calendar.getByText('Lag B', { exact: true })).toBeVisible();
  await teams.selectOption({ label: 'Example HC · Grupp A' });
  await page.getByLabel('Spelare i truppen').selectOption({ label: 'Robin Test' });
  await expect(page.getByRole('heading', { name: 'Spelarstatistik', exact: true })).toBeVisible();
  await expect(page.getByText('Rapporterad statistik från 2 serier eller grupper')).toBeVisible();
  await expect(page.getByText('Vald spelare: Robin Test', { exact: true })).toBeVisible();
  await expect(calendar.getByText('Lag A', { exact: true })).toBeVisible();
  await expect(calendar.getByText('Lag B', { exact: true })).toBeVisible();
  await page.getByLabel('Spelare i truppen').selectOption({ label: 'Välj spelare' });
  await expect(calendar.getByText('Lag B', { exact: true })).toHaveCount(0);
  await page.getByLabel('Spelare i truppen').selectOption({ label: 'Robin Test' });
  await expect(calendar.getByText('Lag B', { exact: true })).toBeVisible();
  await expect(page.locator('#results .player-statistics + .club-match-calendar + .recent-panel')).toBeVisible();
  const played = page.locator('.recent-panel');
  await played.locator('summary').first().click();
  await expect(played.getByText('Other HC', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Spara spelare som favorit' }).click();
  await expect(page.getByRole('button', { name: 'Ta bort spelarfavorit' })).toHaveAttribute('aria-pressed', 'true');
  let releaseIndex;
  indexGate = new Promise(resolve => { releaseIndex = resolve; });
  try {
    await page.reload();
    const favorite = page.locator('#favorite-results').getByText('Robin Test', { exact: true });
    await expect(favorite).toBeVisible();
    await favorite.click();
    await expect(page.locator('#favorite-results').getByText('Rapporterad statistik från 2 serier eller grupper')).toBeVisible();
    await expect(page.locator('#favorite-results .player-statistics + .upcoming-panel + .recent-panel')).toBeVisible();
    await expect(page.locator('#favorite-results').getByText('Hämtar spelscheman från Swehockey…')).toHaveCount(0);
    const total = page.locator('#favorite-results .statistics-total');
    const toggle = total.locator('.statistics-total-toggle');
    const arrow = control => control.evaluate(node => getComputedStyle(node, '::after').rotate);
    const rightEdge = control => control.evaluate(node => node.getBoundingClientRect().right);
    await expect.poll(() => arrow(toggle)).toBe('45deg');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const right = await rightEdge(toggle);
    const headerRight = await rightEdge(total.locator('.statistics-total-header'));
    expect(Math.abs(right - headerRight)).toBeLessThan(2);

    await total.getByRole('button', { name: 'Stäng Totalt', exact: true }).press('Enter');
    await expect(total.getByText('Rapporterad statistik från 2 serier eller grupper')).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(() => arrow(toggle)).toBe('225deg');
    expect(Math.abs(right - await rightEdge(toggle))).toBeLessThan(2);
    await total.getByRole('button', { name: 'Visa Totalt', exact: true }).click();
    await expect(total.getByText('Rapporterad statistik från 2 serier eller grupper')).toBeVisible();
    await page.evaluate(() => sessionStorage.setItem('freshStats', '1'));
    await page.getByRole('button', { name: 'Ladda om spelarens uppgifter' }).click();
    await expect(page.locator('#favorite-results').getByRole('button', { name: 'Mål 10 – visa matchhändelser' })).toBeVisible();
    const events = total.locator('.stat-event-disclosure');
    const eventsSummary = events.locator('summary');
    await total.getByRole('button', { name: 'Mål 10 – visa matchhändelser' }).click();
    await expect(events).toHaveJSProperty('open', true);
    await expect.poll(() => arrow(eventsSummary)).toBe('45deg');
    const eventRight = await rightEdge(eventsSummary);
    await eventsSummary.press('Enter');
    await expect(events).toHaveJSProperty('open', false);
    await expect.poll(() => arrow(eventsSummary)).toBe('225deg');
    expect(Math.abs(eventRight - await rightEdge(eventsSummary))).toBeLessThan(2);
    await expect(total.getByRole('button', { name: 'Mål 10 – visa matchhändelser' })).toBeVisible();
    await eventsSummary.click();
    await expect(events).toHaveJSProperty('open', true);
    await total.getByRole('button', { name: 'Stäng Totalt', exact: true }).click();
    await expect(events).toBeHidden();
    await total.getByRole('button', { name: 'Visa Totalt', exact: true }).click();
    await expect(eventsSummary).toBeVisible();
    await page.evaluate(() => sessionStorage.setItem('changedRoster', '1'));
    await page.getByRole('button', { name: 'Ladda om spelarens uppgifter' }).click();
    await expect(page.getByText('Spelaren kunde inte identifieras i den sparade truppen.')).toBeVisible();
    await expect(favorite).toBeVisible();
    await expect(page.locator('#favorite-results').getByRole('heading', { name: 'Spelarstatistik' })).toHaveCount(0);
  } finally {
    releaseIndex();
  }
  await page.getByRole('button', { name: 'Favorit · Robin Test' }).click();
  await expect(page.locator('#favorites')).toBeHidden();

});
