import { test, expect } from 'playwright/test';

for (const { ambiguous, hanging } of [{ambiguous:false,hanging:false},{ambiguous:true,hanging:false},{ambiguous:false,hanging:true}]) {
  test(hanging ? 'discovered calendar remains usable with suspended IndexedDB and survives a reload' : ambiguous ? 'ambiguous team calendar asks the user to choose' : 'favorite discovers the public calendar address before opening and fetches activities on demand', async ({ page }) => {
    await page.route('**/data/team-calendars.json', route => route.fulfill({ json: { schemaVersion: 1, teams: [] } }));
    await page.addInitScript(({ ambiguous, hanging }) => {
      if (hanging) {
        const open = indexedDB.open.bind(indexedDB);
        indexedDB.open = (name, version) => name === 'hockeykollen-calendars' ? {} : open(name, version);
      }
      const team = 'Testköpings HF';
      const path = '/Teams/Info/TeamRoster/90003#TST';
      localStorage.setItem('hockeykollen.favorites.v1', JSON.stringify([{ name: 'Test, Robin', type: 'players', paths: [path] }]));
      window.requests = [];
      const original = window.fetch.bind(window);
      window.fetch = (input, options) => {
        const url = new URL(String(input), location.href);
        const method = options?.method ?? 'GET';
        if (url.pathname.endsWith('/data/team-calendars.json')) return Promise.resolve(new Response(JSON.stringify({schemaVersion:1,teams:[]})));
        if (url.pathname.endsWith('/data/calendar-discovery.json')) return Promise.resolve(new Response(null,{status:404}));
        if (url.hostname === 'stats.swehockey.se') {
          if (url.pathname === '/Teams/Info/Contacts/90003') {
            window.requests.push('contact');
            return Promise.resolve(new Response('<div class="row"><div><h3>' + team + '</h3></div><div><h3>kontakt@testkoping.se</h3></div></div>'));
          }
          return Promise.reject(new TypeError('Fixture offline'));
        }
        if (url.hostname === 'testkoping.se') {
          window.requests.push('website');
          return Promise.resolve(new Response('<script src="https://g-content.laget.se/Public/Frontend/test.js"></script><script>window.trackingData = {"site":{"siteId":"123","siteName":"Testköping Hockey"}};</script>'));
        }
        if (url.hostname === 'www.laget.se' && url.pathname === '/api2/frontpage/123/menu') {
          window.requests.push('menu');
          return Promise.resolve(new Response(JSON.stringify({teamPicker: {children: [
            {type:'site',name:'Team 11 (U16)',url:'Example11'},
            {type:'site',name:'Team 12 (U15)',url:'Example12'},
            ...(ambiguous ? [{type:'site',name:'Team 11 Blå (U16)',url:'Example11Blue'}] : [])
          ]}})));
        }
        if (url.hostname === 'cal.laget.se') {
          window.requests.push(method + ':' + url.pathname);
          const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10).replaceAll('-', '');
          return Promise.resolve(new Response(method === 'HEAD' ? null : [
            'BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:example','DTSTART:' + date + 'T100000Z',
            'SUMMARY:Isträning från lagets kalender','END:VEVENT','END:VCALENDAR'].join('\r\n'), {headers:{'Content-Type':'text/calendar'}}));
        }
        return original(input, options);
      };
    }, { ambiguous, hanging });
    await page.goto('/');
    const favorite = page.locator('#favorite-results .player-details').first();
    await expect(favorite).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.requests.includes('menu'))).toBe(true);
    if (!ambiguous) await expect.poll(() => page.evaluate(() => window.requests.includes('HEAD:/Example11.ics'))).toBe(true);
    expect(await page.evaluate(() => window.requests.filter(x => x.startsWith('GET:')))).toEqual([]);
    await favorite.locator(':scope > summary').press('Enter');
    const calendar = favorite.locator('.upcoming-panel');
    await calendar.locator(':scope > summary').press('Enter');
    if (ambiguous) {
      const select = calendar.getByRole('combobox', { name: 'Välj lagkalender' });
      await expect(select).toBeVisible();
      await expect(select.locator('option')).toHaveCount(4);
      await select.selectOption({label:'Team 11 (U16) · Laget.se'});
      await calendar.getByRole('button', {name:'Använd vald kalender'}).click();
    }
    await expect(calendar.getByText('Isträning från lagets kalender')).toBeVisible();
    expect(await page.evaluate(() => window.requests.filter(x => x.startsWith('GET:')))).toEqual(['GET:/Example11.ics']);
    if (hanging) {
      const storage = await page.evaluate(() => JSON.parse(localStorage.getItem('hockeykollen.public-calendar-addresses.v1')));
      expect(storage).toHaveLength(1);
      expect(storage[0].url).toBe('https://cal.laget.se/Example11.ics');
      expect(storage[0].events).toEqual([]);
    }
    await page.reload();
    await favorite.locator(':scope > summary').press('Enter');
    await calendar.locator(':scope > summary').press('Enter');
    await expect(calendar.getByText('Isträning från lagets kalender')).toBeVisible();
    expect(await page.evaluate(() => window.requests.filter(x => x === 'menu'))).toEqual([]);
  });
}

test('Svenskalag link is offered for manual import when the provider blocks browser reads', async ({ page }) => {
  await page.route('**/data/team-calendars.json', route => route.fulfill({ json: { schemaVersion: 1, teams: [] } }));
  await page.addInitScript(() => {
    localStorage.setItem('hockeykollen.favorites.v1', JSON.stringify([{ name: 'Test, Robin', type: 'players', paths: ['/Teams/Info/TeamRoster/90003#TST'] }]));
    const original = window.fetch.bind(window);
    window.providerRequests = 0;
    window.fetch = (input, options) => {
      const url = new URL(String(input), location.href);
      if (url.pathname.endsWith('/data/team-calendars.json')) return Promise.resolve(new Response(JSON.stringify({schemaVersion:1,teams:[]})));
      if (url.pathname.endsWith('/data/calendar-discovery.json')) return Promise.resolve(new Response(null,{status:404}));
      if (url.hostname === 'stats.swehockey.se') {
        if (url.pathname === '/Teams/Info/Contacts/90003') return Promise.resolve(new Response('<div class="row"><h3>Testköpings HF</h3><a href="https://www.svenskalag.se/testkoping">Klubbens webbplats</a></div>'));
        return Promise.reject(new TypeError('Fixture offline'));
      }
      if (url.hostname.endsWith('svenskalag.se')) {
        window.providerRequests++;
        return Promise.reject(new TypeError('CORS blocked'));
      }
      return original(input, options);
    };
  });
  await page.goto('/');
  const favorite = page.locator('#favorite-results .player-details').first();
  await favorite.locator(':scope > summary').press('Enter');
  const calendar = favorite.locator('.upcoming-panel');
  await calendar.locator(':scope > summary').press('Enter');
  await expect(calendar.getByRole('link', {name:'Öppna lagets eller klubbens sida på Svenskalag.se'})).toHaveAttribute('href','https://www.svenskalag.se/testkoping');
  await expect(calendar.getByText('Svenskalag.se tillåter inte alltid hämtning', {exact:false})).toBeVisible();
  await expect(calendar.getByText('Importera ICS-fil')).toBeVisible();
  expect(await page.evaluate(() => window.providerRequests)).toBe(0);
});

test('Pages address inventory provides verified Svenskalag link without fetching event contents', async ({ page }) => {
  const identity = JSON.stringify(['/Teams/Info/TeamRoster/90003#TST', 'Testköpings HF']);
  const verified = {name:'U16',provider:'svenskalag',website:'https://www.svenskalag.se/testkoping-u16/kalender',url:'https://cal.svenskalag.se/321',verified:true};
  await page.route('**/data/team-calendars.json', route => route.fulfill({ json: { schemaVersion: 1, teams: [] } }));
  await page.route('**/data/calendar-discovery.json', route => route.fulfill({json:{schemaVersion:1,teams:{[identity]:{status:'found',hint:{website:'https://www.svenskalag.se/testkoping',provider:'svenskalag'},verified,candidates:[verified]}}}}));
  await page.addInitScript(({identity,verified}) => {
    localStorage.setItem('hockeykollen.favorites.v1', JSON.stringify([{ name: 'Test, Robin', type: 'players', paths: ['/Teams/Info/TeamRoster/90003#TST'] }]));
    const original = window.fetch.bind(window);
    window.providerRequests = 0;
    window.fetch = (input, options) => {
      const url = new URL(String(input), location.href);
      if (url.pathname.endsWith('/data/team-calendars.json')) return Promise.resolve(new Response(JSON.stringify({schemaVersion:1,teams:[]})));
      if (url.pathname.endsWith('/data/calendar-discovery.json')) return Promise.resolve(new Response(JSON.stringify({schemaVersion:1,teams:{[identity]:{status:'found',hint:{website:'https://www.svenskalag.se/testkoping',provider:'svenskalag'},verified,candidates:[verified]}}})));
      if (url.hostname.endsWith('svenskalag.se') || url.pathname.startsWith('/Teams/Info/Contacts/')) {
        window.providerRequests++;
        return Promise.reject(new TypeError('Should use build-time metadata'));
      }
      if (url.hostname === 'stats.swehockey.se') return Promise.reject(new TypeError('Fixture offline'));
      return original(input, options);
    };
  }, {identity,verified});
  await page.goto('/');
  const favorite = page.locator('#favorite-results .player-details').first();
  await favorite.locator(':scope > summary').press('Enter');
  const calendar = favorite.locator('.upcoming-panel');
  await calendar.locator(':scope > summary').press('Enter');
  await expect(calendar.getByRole('link', {name:'Öppna lagets eller klubbens sida på Svenskalag.se'})).toHaveAttribute('href', verified.website);
  expect(await page.evaluate(() => window.providerRequests)).toBe(0);
});
