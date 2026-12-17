import { test, expect } from 'playwright/test';

const player = (number, name) => `<div class="lineUpPlayer">${number}. Test, ${name}</div>`;
const lineup = `<div id="groupStandingResultContent"><table>
<tr><th class="tdSubTitle"><h3>Hemmalaget</h3></th></tr>
<tr><th><strong>Goalies</strong></th><td colspan="6">${player(1, 'Sam')}</td></tr>
<tr><th rowspan="2"><strong>1st Line</strong></th><td></td><td colspan="2">${player(2, 'Kim')}</td>
<td colspan="2">${player(3, 'Robin')}</td><td></td></tr>
<tr><td colspan="2">${player(4, 'Charlie')}</td><td colspan="2">${player(5, 'Alex')}</td>
<td colspan="2">${player(6, 'Emil')}</td></tr>
<tr><th><strong>Extra Players</strong></th><td colspan="6">${player(7, 'Max')}</td></tr>
<tr><th class="tdSubTitle"><h3>Bortalaget</h3></th></tr>
<tr><th><strong>Goalies</strong></th><td colspan="6">${player(8, 'Mika')}</td></tr>
</table></div>`;

test('lineup list shows each player and their source position by team', async ({ page }) => {
  await page.addInitScript(markup => {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, options) => String(input) === 'https://stats.swehockey.se/Game/LineUps/123'
      ? Promise.resolve(new Response(markup, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
      : fetch(input, options);
  }, lineup);
  await page.goto('/?test');
  await page.evaluate(async () => {
    const { matchDetails } = await import('/match-details.js');
    document.body.replaceChildren(matchDetails('/Game/Events/123'));
  });
  await page.getByText('Matchdetaljer', { exact: true }).click();
  await expect(page.locator('.lineup-rink').first()).toBeVisible();
  await page.getByRole('button', { name: 'Lista', exact: true }).click();
  const teams = page.locator('.lineup-player-list');
  await expect(teams).toHaveCount(2);
  await expect(page.locator('.lineup-rink').first()).toBeHidden();
  await expect(teams.first().locator('li')).toHaveText([
    '#1 Sam TestMålvakt', '#2 Kim TestVänsterback', '#3 Robin TestHögerback', '#4 Charlie TestVänsterforward',
    '#5 Alex TestCenter', '#6 Emil TestHögerforward', '#7 Max TestPosition saknas'
  ]);
  await expect(teams.last().locator('li')).toHaveText('#8 Mika TestMålvakt');
  await page.getByRole('button', { name: 'Rink', exact: true }).click();
  await expect(page.locator('.lineup-rink').first()).toBeVisible();
});

