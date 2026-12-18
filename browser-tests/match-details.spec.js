import { test, expect } from 'playwright/test';

const eventPage = `<div id="groupStandingResultContent"><table>
<tr><td class="tdInfoArea">Live · Game time: 23:10</td></tr>
<tr><th class="tdSubTitle"><h3>1st period</h3></th></tr>
<tr><td>00:00</td><td>GK In</td><td>AAA</td><td>1. A, Alex</td></tr>
<tr><th class="tdSubTitle"><h3>2nd period</h3></th></tr>
<tr><td>22:30</td><td>2 min</td><td>AAA</td><td>8. A, Sam</td><td>Tripping (22:30 - 24:30)</td></tr>
<tr><td>23:00</td><td>TO</td><td>BBB</td><td>Timeout</td></tr>
<tr><td>20:00</td><td>2 min</td><td>BBB</td><td>4. B, Kim</td><td>Roughing (20:00 - 22:00)</td></tr>
</table></div>`;

test('newest game events first, independent period collapse and active penalties above details', async ({ page }) => {
  await page.addInitScript(markup => {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, options) => String(input) === 'https://stats.swehockey.se/Game/Events/123'
      ? Promise.resolve(new Response(markup, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
      : fetch(input, options);
  }, eventPage);
  await page.goto('/?test');
  await page.evaluate(async () => {
    const { matchDetails, livePenaltyOverview } = await import('/match-details.js');
    document.body.replaceChildren(livePenaltyOverview('/Game/Events/123'), matchDetails('/Game/Events/123'));
  });
  const penalties = page.locator('.live-penalties');
  await expect(penalties).toBeVisible();
  await expect(penalties.locator('li')).toHaveCount(1);
  await expect(penalties.locator('li')).toContainText('AAA · 8. A, Sam · 2 min · Tripping · 1:20 kvar');
  await page.getByText('Matchdetaljer', { exact: true }).click();
  await page.getByRole('button', { name: 'Händelser', exact: true }).click();
  const period = page.locator('.event-period[data-period="2"]');
  await expect(period.locator('time')).toHaveText(['23:00', '22:30', '20:00']);
  await expect(period).toHaveAttribute('open', '');
  await period.locator('summary').click();
  await expect(period.locator('ol')).toBeHidden();
  await page.locator('.event-period[data-period="1"] summary').click();
  await expect(page.locator('.event-period[data-period="1"] time')).toBeVisible();
});


test('player totals and group statistics distinguish goals, assists and penalties', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const { playerStatistics } = await import('/player-statistics.js');
    const original = window.fetch.bind(window);
    const markup = '<div id="groupStandingResultContent"><table><tr><th class="tdSubTitle"><h3>1st period</h3></th></tr>' +
      '<tr><td>01:05</td><td>1-0 (EQ)</td><td>AAA</td><td>3. Test, Sam<span>(1)</span><div>4. Test, Kim</div></td></tr>' +
      '<tr><td>02:10</td><td>2-0 (EQ)</td><td>AAA</td><td>4. Test, Kim<div>3. Test, Sam</div></td></tr>' +
      '<tr><td>03:20</td><td>2 min</td><td>AAA</td><td>3. Test, Sam</td></tr></table></div>';
    window.fetch = (input, options) => {
      const url = String(input);
      if (url.includes('player-stats/99999')) return Promise.resolve(Response.json({ AAA: { 'Sam Test': { G:'1', A:'1', TP:'2', PIM:'2' } } }));
      if (url.includes('matches/99999')) return Promise.resolve(Response.json([['2026-11-12', 'AAA - BBB', '2 - 0', '', '/Game/Events/99999']]));
      if (url.includes('Game/Events/99999')) return Promise.resolve(new Response(markup));
      return original(input, options);
    };
    const path = '/Teams/Info/TeamRoster/99999#AAA';
    const player = { name: 'Sam Test', entries: [{ team: 'AAA', path }] };
    const stats = playerStatistics(player, new Map([[path, [player]]]));
    document.body.replaceChildren(stats.total, stats.forGroup('99999'));
  });
  const cards = page.locator('.statistics-card');
  await expect(cards).toHaveCount(2);
  for (const card of await cards.all()) {
    for (const [label, time] of [['Mål','01:05'], ['Assist','02:10'], ['Utvisningsminuter','03:20']]) {
      await card.getByRole('button', { name: new RegExp(label) }).click();
      await expect(card.locator('li')).toHaveText([new RegExp(time)]);
    }
    await card.getByRole('button', { name: /Poäng/ }).click();
    await expect(card.locator('li')).toHaveCount(2);
  }
});

test('match series label opens the card; external series links are in the body', async ({ page }) => {
  await page.goto('/?test');
  await page.evaluate(async () => {
    const { gameRow } = await import('/series.js');
    const card = gameRow(['2026-12-19 18:00', 'AAA - BBB', '', '', '/Game/Events/123'], '', '99999', {
      archive: true, calendarOnly: true, leagues: ['Testserie']
    });
    document.body.replaceChildren(card);
  });
  const card = page.locator('.match-card');
  const summary = card.locator('summary').first();
  const series = summary.getByText('Testserie', { exact: true });
  const link = card.locator('.match-series-links a', {hasText:'Testserie'});
  await expect(summary.locator('a')).toHaveCount(0);
  await expect(link).toBeHidden();
  await series.click();
  await expect(card).toHaveAttribute('open', '');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', 'https://stats.swehockey.se/ScheduleAndResults/Overview/99999');
  await expect(link).toHaveAttribute('target', '_blank');
  await summary.press('Enter');
  await expect(card).not.toHaveAttribute('open', '');
});

test('Pages player statistics find live match events without generated per-series data', async ({ page }) => {
  await page.goto('/HockeyKollen/');
  await page.evaluate(async () => {
    const { playerStatistics } = await import(new URL('player-statistics.js', document.baseURI).href);
    const original = window.fetch.bind(window);
    const statistics = '<a id="AAA"></a><table class="tblBorderNoPad"><tr><td><table class="tblContent">' +
      '<tr><th>Name</th><th>GP</th><th>G</th><th>A</th><th>TP</th><th>PIM</th></tr>' +
      '<tr><td>Test, Sam</td><td>1</td><td>1</td><td>0</td><td>1</td><td>2</td></tr></table></td></tr></table>';
    const schedule = '<table id="groupStandingResultContent"><tr><td><div class="dateLink">2026-11-12 18:00</div></td>' +
      '<td>AAA - BBB</td><td><a href="javascript:openonlinewindow(\'/Game/Events/99998\',\'\')">2 - 0</a></td><td>Ishallen</td></tr></table>';
    const events = '<div id="groupStandingResultContent"><table><tr><th class="tdSubTitle"><h3>1st period</h3></th></tr>' +
      '<tr><td>01:05</td><td>1-0 (EQ)</td><td>AAA</td><td>3. Test, Sam</td></tr>' +
      '<tr><td>03:20</td><td>2 min</td><td>AAA</td><td>3. Test, Sam</td></tr></table></div>';
    window.fetch = (input, options) => {
      const url = String(input);
      if (url.includes('player-stats/99998') || url.includes('matches/99998')) return Promise.resolve(new Response('', { status: 404 }));
      if (url.includes('PlayersByTeam/99998')) return Promise.resolve(new Response(statistics));
      if (url.includes('ScheduleAndResults/Schedule/99998')) return Promise.resolve(new Response(schedule));
      if (url.includes('Game/Events/99998')) return Promise.resolve(new Response(events));
      return original(input, options);
    };
    const path = '/Teams/Info/TeamRoster/99998#AAA';
    const player = { name: 'Sam Test', entries: [{ team: 'AAA', path, league: 'Testserie' }] };
    const rosters = new Map([[path, [player]]]);
    const indexed = playerStatistics(player, rosters);
    const live = playerStatistics(player, rosters, { live: true });
    document.body.replaceChildren(indexed.total, live.total);
  });
  const cards = page.locator('.statistics-card');
  await expect(cards).toHaveCount(2);
  for (const card of await cards.all()) {
    await card.getByRole('button', { name: /Utvisningsminuter/ }).click();
    await expect(card.locator('li')).toHaveText([/03:20/]);
    await card.getByRole('button', { name: /Mål/ }).click();
    await expect(card.locator('li')).toHaveText([/01:05/]);
    await expect(card.locator('.stat-events > p[role="status"]')).not.toContainText('Vissa matchuppgifter saknas');
  }
});


test('postponed match is labeled and has no TV, map or fullscreen link', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-18T12:00:00Z'));
  await page.goto('/?test');
  const phase = await page.evaluate(async () => {
    const { gameRow } = await import('/series.js');
    const { matchPhase, matchCalendar } = await import('/match-calendar.js');
    const pending = ['2026-12-19 18:00', 'AAA - BBB Postponed', 'Postponed', 'Ishallen', ''];
    const normal = ['2027-01-09 18:00', 'AAA - BBB', '', 'Ishallen', ''];
    const calendar = matchCalendar({ onPick: () => {} });
    document.body.replaceChildren(calendar.panel, gameRow(pending, '', '99999', { archive: true }), gameRow(normal, '', '99999', { archive: true }));
    calendar.setRows([pending, normal]);
    return matchPhase(pending);
  });
  expect(phase).toBe('postponed');
  const cards = page.locator('.match-card');
  await cards.first().locator(':scope > summary').click();
  await expect(cards.first().locator('.match-score')).toHaveText('Uppskjuten');
  await expect(cards.first().locator('.match-teams')).not.toContainText('Postponed');
  await expect(page.locator('[data-day="2026-12-19"] [data-phase="postponed"]')).toHaveCSS('background-color', 'rgb(244, 163, 64)');
  await expect(cards.first().locator(':scope > summary time')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(cards.last().locator(':scope > summary time')).toHaveCSS('text-decoration-line', 'none');
  await expect(cards.first().locator('a[aria-label*="Svensk Hockey TV"]')).toHaveCount(0);
  await expect(cards.first().locator('.venue-link, button[aria-label="Helskärm"]')).toHaveCount(0);
  await expect(cards.first().locator('a[aria-label*="Swehockey"]')).toHaveCount(1);
  await expect(cards.last().locator('a[aria-label*="Svensk Hockey TV"], .venue-link, button[aria-label="Helskärm"]')).toHaveCount(3);
});
