import { test, expect } from 'playwright/test';

const name = 'Test, Robin'
const team = 'Testköpings HF'
const roster = '/Teams/Info/TeamRoster/90003#TST'

test('player card shows live games and finds opponents beyond the latest five completed games', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-12T12:00Z') });
  await page.addInitScript(({ name, team, roster }) => {
    localStorage.setItem('hockeykollen.favorites.v1', JSON.stringify([{ name, type: 'players', paths: [roster] }]));
    const table = rows => '<table id="groupStandingResultContent">' + rows + '</table>';
    const game = (day, opponent, id, score) => '<tr><td><span class="dateLink">' + day + ' 12:00</span></td><td>'
      + team + ' - ' + opponent + '</td><td><a href="/Game/Events/' + id + '">' + score + '</a></td><td>Ishallen</td></tr>';
    const schedule = table(game('2026-12-12', 'Livemotståndet', 500, '') +
      Array.from({ length: 5 }, (_, i) => game('2026-12-0' + (i + 2), 'Nyligen ' + i, 501 + i, '3 - 1')).join(''));
    const friendlySchedule = table(game('2026-12-01', 'Äldre HC', 506, '2 - 1'));
    const overview = '<h1>U16</h1><select><option value="/ScheduleAndResults/Overview/21187">Träningsmatcher U16</option></select>';
    const live = '<div class="row d-sm-flex"><div class="col-12 m-0 text-left">Period 1 · 07:04</div>'
      + '<div class="h2">' + team + '</div><div class="h2">Livemotståndet</div>'
      + '<div class="Result"><a href="/Game/Events/500">1 - 0</a></div></div>';
    const lineup = table('<tr><th class="tdSubTitle"><h3>' + team + '</h3></th></tr>'
      + '<tr><td><div class="lineUpPlayer">' + name + '</div></td></tr>');
    const fetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(String(input), location.href);
      if (url.hostname === 'cal.laget.se' && url.pathname === '/TestkopingTeam11.ics') {
        return Promise.resolve(new Response(['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT',
          'UID:500@laget.se', 'DTSTART:20261212T110000Z', 'DTEND:20261212T130000Z',
          'SUMMARY:Match ' + team + ' - Livemotståndet',
          'DESCRIPTION:Samlingstid kl. 10:45\\nLäs mer om matchen\\nhttps://www.laget.se/TestkopingTeam11/Division/Game/1/500',
          'END:VEVENT', 'END:VCALENDAR'].join('\r\n')));
      }
      if (url.hostname !== 'stats.swehockey.se') return fetch(input, options);
      if (url.pathname === '/ScheduleAndResults/Schedule/90003') return Promise.resolve(new Response(schedule));
      if (url.pathname === '/ScheduleAndResults/Overview/90003') return Promise.resolve(new Response(overview));
      if (url.pathname === '/ScheduleAndResults/Schedule/21187') return Promise.resolve(new Response(friendlySchedule));
      if (url.pathname === '/ScheduleAndResults/Live/90003') {
        return Promise.resolve(new Response(live.replace('Period 1 · 07:04', window.fixtureLivePhase || 'Period 1 · 07:04')));
      }
      if (/^\/Game\/LineUps\/50[1-6]$/.test(url.pathname)) return Promise.resolve(new Response(lineup));
      return Promise.reject(new TypeError('Offline fixture'));
    };
  }, { name, team, roster });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const favorite = page.locator('#favorite-results .player-details').first();
  await favorite.locator(':scope > summary').press('Enter');
  const livePanel = favorite.locator('section:has(> h3:text-is("Spelarstatistik")) + section');
  await expect(livePanel.getByText('Livemotståndet')).toBeVisible();
  await expect(livePanel.locator('.match-live')).toHaveText('Period 1 · 07:04');
  const calendarUrl = 'https://www.laget.se/TestkopingTeam11/Event/Month/2026/12#js-event-12-500';
  await expect(favorite.locator('.upcoming-panel')).toHaveJSProperty('open', false);
  await expect(livePanel.getByLabel('Öppna kalenderpost')).toHaveAttribute('href', calendarUrl);
  await expect(livePanel.locator('.calendar-note')).toContainText('10:45');
  await livePanel.getByRole('button', { name: 'Helskärm' }).click();
  await expect(page.locator('dialog').getByLabel('Öppna kalenderpost')).toHaveAttribute('href', calendarUrl);
  await expect(page.locator('dialog .match-live')).toHaveText('Period 1 · 07:04');
  await page.evaluate(() => { window.fixtureLivePhase = 'Period 2 · 00:26'; });
  await page.clock.fastForward(61_000);
  await expect(page.locator('dialog .match-live')).toHaveText('Period 2 · 00:26');
  await expect(livePanel.locator('.match-live')).toHaveText('Period 2 · 00:26');
  await page.getByText('Stäng helskärm').click();
  const played = favorite.locator('.recent-panel');
  await played.locator('summary').first().click();
  await expect(played.getByText('Nyligen 4', { exact: true })).toBeVisible();
  await expect(played.getByText('Äldre HC', { exact: true })).toHaveCount(0);
  const friendlyOnly = played.getByRole('checkbox', { name: 'Visa bara träningsmatcher' });
  await friendlyOnly.check();
  await expect(played.getByText('Äldre HC', { exact: true })).toBeVisible();
  await expect(played.locator('.match-summary')).toHaveCount(1);
  const seriesLink = 'https://stats.swehockey.se/ScheduleAndResults/Overview/21187';
  const matchHeader = played.locator('.match-summary');
  await expect(matchHeader.getByRole('link')).toHaveCount(0);
  await expect(matchHeader).toContainText('Träningsmatcher U16');
  await expect(played.locator('.calendar-series-legend').getByRole('link')).toHaveAttribute('href', seriesLink);
  const matchSeriesLink = played.locator('.match-series-links a');
  await expect(matchSeriesLink).toHaveAttribute('href', seriesLink);
  await expect(matchSeriesLink).toBeHidden();
  await played.getByText('Äldre HC', { exact: true }).click();
  await expect(matchSeriesLink).toBeVisible();
  await played.getByRole('button', { name: 'Helskärm', exact: true }).click();
  const fullscreen = page.getByRole('dialog', { name: team + ' - Äldre HC' });
  await expect(fullscreen.getByText('Äldre HC', { exact: true })).toBeVisible();
  await expect(fullscreen.locator('.match-details')).toHaveJSProperty('open', true);
  await fullscreen.getByRole('button', { name: 'Stäng helskärm' }).click();
  await expect(fullscreen).toHaveCount(0);
  await expect(played.getByRole('button', { name: 'Helskärm', exact: true })).toBeFocused();
  const selectedMatch = page.getByRole('button', { name: 'Vald match', exact: true });
  await expect(selectedMatch).toBeVisible();
  await friendlyOnly.uncheck();
  const filter = played.getByRole('searchbox', { name: 'Filtrera händelser' });
  await filter.fill('aldre hc');
  await expect(played.getByText('Äldre HC', { exact: true })).toBeVisible();
  await expect(played.locator('.match-summary')).toContainText('Träningsmatcher U16');
  await filter.fill('Livemotståndet');
  await expect(played.getByText('Inga bekräftade spelade matcher matchar lagnamnet.')).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await selectedMatch.click();
  await expect(fullscreen.getByText('Äldre HC', { exact: true })).toBeVisible();
  await fullscreen.getByRole('button', { name: 'Ta bort vald match' }).click();
  await expect(fullscreen).toHaveCount(0);
  await expect(selectedMatch).toBeHidden();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(selectedMatch).toBeHidden();
});

test('favorites use the calendar for matches and team filtering', async ({ page }) => {
  await page.addInitScript(({ name, team, roster }) => {
    if (!localStorage.getItem('hockeykollen.favorites.v1')) {
      localStorage.setItem('hockeykollen.favorites.v1', JSON.stringify([{ name, type: 'players', paths: [roster] }]));
    }
    const fetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(String(input), location.href);
      if (url.pathname === '/matches/90003.json') {
        const date = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
        return Promise.resolve(new Response(JSON.stringify([
          [date(-3), team + ' - Testmotståndet', '3 - 1', 'Ishallen', ''],
          [date(3), 'Testmotståndet - ' + team, '', 'Ishallen', '']
        ])));
      }
      if (['cal.laget.se', 'stats.swehockey.se'].includes(url.hostname)) return Promise.reject(new TypeError('Offline fixture'));
      return fetch(input, options);
    };
  }, { name, team, roster });
  await page.goto('/');
  const favorite = page.locator('#favorite-results .player-details').first();
  await favorite.locator(':scope > summary').press('Enter');
  await expect(favorite.getByText('Matchresultat för favoriten', { exact: true })).toHaveCount(0);
  await expect(favorite.getByText('Spelade matcher', { exact: true })).toBeVisible();

  const calendar = favorite.locator('.upcoming-panel');
  await calendar.locator(':scope > summary').click();
  const filter = calendar.getByRole('searchbox', { name: 'Filtrera händelser' });
  await filter.fill('testmotstandet');
  const matches = calendar.locator('.match-summary').filter({ hasText: 'Testmotståndet' });
  await expect(matches).toHaveCount(2);
  await expect(matches.first()).toContainText('3-1');
  await filter.fill('saknat lag');
  await expect(matches).toHaveCount(0);
  await expect(calendar.getByText('Inga matcher hittades.', { exact: false })).toBeVisible();

  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(() => { window.beforeAppReload = true; });
  const menu = page.locator('#settings-menu');
  const reload = menu.getByRole('button', { name: 'Ladda om appen', includeHidden: true });
  await expect(reload).toBeHidden();
  await menu.locator('summary').click();
  await reload.click();
  await page.waitForFunction(() => !window.beforeAppReload);
  await expect(calendar).toHaveJSProperty('open', true);
  await filter.fill('testmotstandet');
  await expect(matches).toHaveCount(2);
});


