import { test, expect } from 'playwright/test';

test('match cards show gathering times from both Testköping teams', async ({ page }) => {
  const team = 'Testköpings HF';
  const matches = [
    { series: '90006', feed: 'TestkopingTeam12', day: '2026-12-11', start: '19:15', time: '18:00', opponent: 'Exempelstad IK' },
    { series: '90003', feed: 'TestkopingTeam11', day: '2026-12-12', start: '09:45', time: '08:30', opponent: 'Demoklubbens IK' }
  ];
  await page.clock.setFixedTime(new Date('2026-12-11T12:00Z'));
  await page.addInitScript(({ team, matches }) => {
    const fixtures = new Map();
    for (const { series, feed, day, start, time, opponent } of matches) {
      const pairing = opponent + ' - ' + team;
      fixtures.set(new URL('matches/' + series + '.json', location.href).href,
        JSON.stringify([[day + ' ' + start, pairing, '', '', '']]));
      fixtures.set('https://cal.laget.se/' + feed + '.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0',
        'BEGIN:VTIMEZONE', 'TZID:W. Europe Standard Time', 'BEGIN:STANDARD',
        'DTSTART:20261025T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'END:STANDARD', 'END:VTIMEZONE',
        'BEGIN:VEVENT', 'UID:' + series + '@laget.se',
        'DTSTART;TZID=W. Europe Standard Time:' + day.replaceAll('-', '') + 'T' + start.replace(':', '') + '00',
        'SUMMARY:Match ' + pairing, 'DESCRIPTION:Samlingstid\\n' + day + ' ' + time + '\\n\\nLäs mer om matchen\\nhttps://www.laget.se/game/' + series,
        'LOCATION:Ishallen vid idrottscentrum – träningshall B', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
      );
    }
    const fetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (fixtures.has(url.href)) return Promise.resolve(new Response(fixtures.get(url.href)));
      if (url.hostname === 'stats.swehockey.se') return Promise.reject(new TypeError('Offline fixture'));
      return fetch(input, options);
    };
  }, { team, matches });
  await page.goto('/');
  await page.evaluate(async ({ team, matches }) => {
    const { seriesList, teamMatchCalendar } = await import('/series.js');
    const entries = matches.map(({ series }) => ({ team, league: 'Serie ' + series, path: '/Teams/Info/TeamRoster/' + series + '#TST' }));
    const calendar = teamMatchCalendar(entries, {});
    const series = seriesList(entries, new Map());
    calendar.open = series.open = true;
    document.body.append(calendar, series);
  }, { team, matches });
  for (const { series, opponent, time, feed, day } of matches) {
    const calendarCard = page.locator('body > .upcoming-panel .match-card').filter({ hasText: opponent });
    const calendarNote = calendarCard.locator('.calendar-note');
    await expect(calendarNote).toContainText('Samlingstid kl. ' + time);
    await calendarCard.locator('.match-summary').click();
    await expect(calendarNote).toBeVisible();
    await page.locator('body > .series-list-panel [data-series-id="' + series + '"]').click();
    const seriesCard = page.locator('body > .series-list-panel .match-card').filter({ hasText: opponent });
    const seriesNote = seriesCard.locator('.calendar-note');
    await expect(seriesNote).toContainText('Samlingstid kl. ' + time);
    if (!await seriesNote.isVisible()) await seriesCard.locator('.match-summary').click();
    await expect(seriesNote).toBeVisible();
    await expect(seriesCard.locator('.match-summary time')).toHaveText(await calendarCard.locator('.match-summary time').innerText());
    await seriesNote.locator('summary').click();
    await expect(seriesNote.locator('p')).toBeHidden();
    await expect(seriesCard.locator('.match-refresh')).toBeVisible();
    await seriesNote.locator('summary').click();
    await expect(seriesNote.locator('p')).toBeVisible();
    for (const card of [calendarCard, seriesCard]) {
      await expect(card.locator('.venue-link')).toHaveAttribute('href', /maps.*query=Ishallen/);
      await expect(card.getByLabel('Öppna kalenderpost')).toHaveAttribute('href', 'https://www.laget.se/' + feed + '/Event/Month/2026/12#js-event-' + day.slice(-2) + '-' + series);
    }
    const expand = seriesCard.getByRole('button', { name: 'Helskärm' });
    await expect(expand.locator('svg')).toBeVisible();
    const original = page.viewportSize();
    for (const width of [320, 375, original.width]) {
      await page.setViewportSize({ width, height: original.height });
      const venue = seriesCard.getByRole('link', { name: /Ishallen.*Google Maps/ });
      await expect(venue.locator('span')).toHaveText('Ishallen vid idrottscentrum – träningshall B');
      await expect.poll(() => venue.locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
      expect(await venue.evaluate(link => link.scrollWidth <= link.clientWidth && link.getBoundingClientRect().right <= window.innerWidth)).toBeTruthy();
      const icons = seriesCard.locator('.match-refresh > *');
      await expect(icons).toHaveCount(6);
      const boxes = await icons.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      expect(boxes.every(box => Math.abs(box.top - boxes[0].top) < 1 && box.right <= width &&
        box.width >= 33 && box.height >= 33)).toBeTruthy();
    }
    await expand.click();
    await expect(page.locator('dialog').getByLabel('Öppna kalenderpost')).toBeVisible();
    await page.getByText('Stäng helskärm').click();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.locator('#selected-match')).toBeInViewport();
  }
});

test('calendar settings import, filter and retain activities across a reload', async ({ page, context }) => {
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (['cal.laget.se', 'stats.swehockey.se'].includes(url.hostname)) {
        return Promise.reject(new TypeError('Simulated network failure'));
      }
      return fetch(input, options);
    };
  });

  async function settings() {
    await expect(page.locator('#updated')).toContainText('Register hämtat');
    await page.locator('#query').fill('Testköpings HF');
    await page.getByRole('button', { name: 'Sök', exact: true }).click();
    const card = page.locator('#results .player-details').filter({ hasText: 'Testköpings HF' }).first();
    await card.locator('summary').first().click();
    const calendar = card.locator('.upcoming-panel');
    await calendar.locator(':scope > summary').click();
    await calendar.getByText('Kalenderinställningar', { exact: true }).click();
    return calendar;
  }

  await page.goto('/');
  let calendar = await settings();
  let team = calendar.getByRole('group', { name: 'Testköping Team 11' });
  await expect(team.getByText('Visar senast publicerade kalender', { exact: false })).toBeVisible();

  const date = new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10);
  const eventTitle = 'Isträning för kalenderprovet';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hockeykollen Tests//EN', 'BEGIN:VEVENT',
    'UID:example', 'DTSTART;VALUE=DATE:' + date.replaceAll('-', ''), 'SUMMARY:' + eventTitle,
    'DESCRIPTION:<img src=x onerror=alert(1)>', 'END:VEVENT', 'END:VCALENDAR'
  ];
  await team.getByLabel('Importera ICS-fil').setInputFiles({
    name: 'calendar-test.ics', mimeType: 'text/calendar', buffer: Buffer.from(lines.join('\r\n'))
  });
  await expect(team.getByText('calendar-test.ics', { exact: false })).toBeVisible();
  const day = calendar.locator('button[data-day="' + date + '"]');
  await day.click();
  await expect(calendar.getByText(eventTitle, { exact: true })).toBeVisible();
  const summary = calendar.locator('.external-activity summary').filter({ hasText: eventTitle });
  const description = calendar.getByText('<img src=x onerror=alert(1)>', { exact: true });
  await expect(description).toBeHidden();
  await summary.click();
  await expect(description).toBeVisible();
  await summary.focus();
  await summary.press('Enter');
  await expect(description).toBeHidden();
  await calendar.getByRole('checkbox', { name: 'Isträningar' }).uncheck();
  await expect(calendar.getByText(eventTitle, { exact: true })).toHaveCount(0);
  await calendar.getByRole('checkbox', { name: 'Isträningar' }).check();

  await page.evaluate(ics => {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      if (String(input) !== 'https://calendar.test/team') return fetch(input, options);
      if (window.calendarUnavailable) return Promise.reject(new TypeError('Simulated network failure'));
      return Promise.resolve(new Response(ics));
    };
  }, lines.map(line => line.replace('UID:example', 'UID:subscription').replace(eventTitle, 'Abonnerad aktivitet')).join('\r\n'));
  await team.getByLabel('Kalenderadress').fill('https://calendar.test/team');
  await team.getByRole('button', { name: 'Lägg till', exact: true }).click();
  const subscription = team.locator('li').filter({ hasText: 'iCalendar' });
  await expect(subscription).toContainText('Senast synkad');
  await expect(calendar.getByText('Abonnerad aktivitet', { exact: true })).toBeVisible();
  await page.evaluate(() => { window.calendarUnavailable = true; });
  await subscription.getByRole('button', { name: 'Uppdatera', exact: true }).click();
  await expect(subscription).toContainText('Hämtningen misslyckades');
  await expect(calendar.getByText('Abonnerad aktivitet', { exact: true })).toBeVisible();

  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  calendar = await settings();
  team = calendar.getByRole('group', { name: 'Testköping Team 11' });
  await expect(team.getByText('calendar-test.ics', { exact: false })).toBeVisible();
  await calendar.locator('button[data-day="' + date + '"]').click();
  await expect(calendar.getByText(eventTitle, { exact: true })).toBeVisible();
  await expect(calendar.getByText('Abonnerad aktivitet', { exact: true })).toBeVisible();
});


test('completed match has a calendar button without opening the team calendar or reaching laget.se', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = (input, options) => {
      if (String(input) === 'https://cal.laget.se/TestkopingTeam12.ics') {
        return window.testCalendar ? Promise.resolve(new Response(window.testCalendar))
          : Promise.reject(new TypeError('Calendar offline'));
      }
      return original(input, options);
    };
  });
  await page.route('**/data/calendars/match-links.json', route => route.fulfill({ json: {
    '90006|2026-12-13 10:50|Testköpings HF - Provhamns IF': {
      calendar: 'testkopings-hf-2012:laget', url: 'https://www.laget.se/TestkopingTeam12/Event/Month/2026/12#js-event-13-99003'
    }
  }}));
  await page.goto('/');
  await page.evaluate(async () => {
    const { gameRow } = await import('/series.js');
    const game = ['2026-12-13 10:50', 'Testköpings HF - Provhamns IF', '3 - 7', 'Testköpings Ishall', '/Game/Events/500'];
    document.body.replaceChildren(gameRow(game, '', '90006'), gameRow(['2026-12-14 10:50', ...game.slice(1)], '', '90006'));
  });
  const card = page.locator('.match-card').first();
  await card.locator('.match-summary').click();
  const link = card.getByLabel('Öppna kalenderpost');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', 'https://www.laget.se/TestkopingTeam12/Event/Month/2026/12#js-event-13-99003');
  await expect(page.locator('.match-card').last().getByLabel('Öppna kalenderpost')).toHaveCount(0);
  const retry = card.getByRole('button', { name: 'Försök igen' });
  await expect(retry).toBeVisible();
  await page.evaluate(() => { window.testCalendar = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:completed',
    'DTSTART:20261213T095000Z', 'DTEND:20261213T115000Z',
    'SUMMARY:Match Testköpings HF - Provhamns IF',
    'DESCRIPTION:Samlingstid\\n2026-12-13 09:40\\nÖvrig info\\nTestanteckning',
    'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n'); });
  await retry.click();
  await expect(card.locator('.calendar-note')).toContainText('Samlingstid kl. 09:40');
  await expect(card.locator('.calendar-note')).toContainText('Testanteckning');
  await expect(retry).toBeHidden();
  await card.getByRole('button', { name: 'Helskärm' }).click();
  await expect(page.locator('dialog .calendar-note')).toContainText('Testanteckning');
  await expect(page.locator('dialog').getByLabel('Öppna kalenderpost')).toBeVisible();
});

test('home screen shows Team 12 calendar and notes even if storage hangs', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => name === 'hockeykollen-calendars' ? {} : open(name, version);
    const original = window.fetch.bind(window);
    window.fetch = (input, options) => String(input).includes('TestkopingTeam12.ics')
      ? Promise.resolve(new Response(['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT',
        'UID:99003@laget.se', 'DTSTART:20261213T095000Z', 'DTEND:20261213T115000Z',
        'SUMMARY:Match Testköpings HF - Provhamns IF',
        'DESCRIPTION:Samlingstid kl. 09:40\\nLäs mer om matchen\\nhttps://www.laget.se/TestkopingTeam12/Division/Game/99001/99002',
        'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))) : original(input, options);
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const { gameRow } = await import('/series.js');
    document.body.replaceChildren(gameRow(['2026-12-13 10:50', 'Testköpings HF - Provhamns IF', '3 - 7', 'Testköpings Ishall'], '', '90006'));
  });
  await page.locator('.match-summary').click();
  await expect(page.locator('.calendar-note')).toContainText('09:40');
  await expect(page.getByLabel('Öppna kalenderpost')).toHaveAttribute('href',
    'https://www.laget.se/TestkopingTeam12/Event/Month/2026/12#js-event-13-99003');
});
