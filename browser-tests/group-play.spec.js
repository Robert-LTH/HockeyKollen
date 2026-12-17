import { test, expect } from 'playwright/test';

const clubPath = '/District/Test/Example/ScheduleAndResults/Overview/124';
const roster = (league, title = league) => `<title>${title} | stats.swehockey.se</title><h1>${league}</h1><a id="AAA"></a><table class="tblBorderNoPad">
<tr><th class="tdTitle">Example HC</th></tr>
<tr><td>1</td><td><strong>Test, Robin</strong></td><td>2011-01-01</td><td>F</td></tr></table>`;
const standings = `<div id="groupStandingResultContent"><table class="tblContent">
<tr><td><h2>Standings</h2></td></tr>
<tr><th>RK</th><th>Team</th><th>GP</th><th>TP</th></tr>
<tr><td>1</td><td>Example HC</td><td>2</td><td>6</td></tr>
<tr><td>2</td><td>Other HC</td><td>2</td><td>0</td></tr>
</table></div>`;

test('a newly discovered group appears under Serier and shows official points', async ({ page }) => {
  await page.addInitScript(fixtures => {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(String(input), location.href);
      if (url.hostname !== 'stats.swehockey.se') return fetch(input, options);
      const body = fixtures[url.pathname];
      return Promise.resolve(new Response(body ?? '', {
        status: body ? 200 : 404,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      }));
    };
  }, {
    [clubPath]: '<h1>Example HC</h1><a href="/District/Test/Example/ScheduleAndResults/Overview/124">U16P DM</a>',
    '/District/Test/Example/ScheduleAndResults/Overview/124':
      '<h1>U16P DM</h1><a href="/District/Test/Example/ScheduleAndResults/Schedule/456">U16P DM Slutspel A</a>',
    '/Teams/Info/TeamRoster/123': roster('Grundserie', 'U16P DM Grundserie 3'),
    '/Teams/Info/TeamRoster/456': roster('U16P DM Slutspel A'),
    '/ScheduleAndResults/Standings/456': standings
  });
  await page.goto('/?test');
  await page.evaluate(clubPath => Promise.all([import('/series.js'), import('/calendar-refresh.js')])
    .then(([{ seriesList }, { discoverCalendarEntries }]) => {
      const entries = [{ league: 'Grundserie', team: 'Example HC', path: '/Teams/Info/TeamRoster/123#AAA' }];
      document.body.replaceChildren(seriesList(entries, new Map(), undefined, undefined,
        () => discoverCalendarEntries(entries, [{ name: 'Example HC', path: clubPath }], 'Robin Test')));
    }), clubPath);
  await page.getByText('Serier', { exact: true }).click();
  await expect(page.getByRole('button', { name: /U16P DM Grundserie 3/ })).toBeVisible();
  await page.getByRole('button', { name: /U16P DM Slutspel A/ }).click();
  await page.getByText('Visa tabell', { exact: true }).click();
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader', { name: 'Poäng' })).toBeVisible();
  await expect(table.getByRole('row').nth(1)).toContainText('Example HC');
  await expect(table.getByRole('row').nth(1).getByRole('cell').last()).toHaveText('6');
});

