import { test, expect } from 'playwright/test';

test('section arrows use the right edge and remain stable on open/close', async ({ page }) => {
  await page.goto('/');
  // Exercise the real CSS and native controls on representative section types
  // without requesting live match data.
  await page.evaluate(() => {
    const root = document.createElement('section');
    root.id = 'disclosure-fixture';
    root.style.width = '100%';
    for (const [detailsClass, summaryClass] of [
      ['player-details', 'result'],
      ['match-card', 'match-summary'],
      ['series-panel', 'series-heading'],
      ['series-panel upcoming-panel', 'series-heading'],
      ['standings-panel', ''],
      ['roster', ''],
      ['stat-event-disclosure', ''],
      ['event-period', ''],
      ['external-calendar-settings', ''],
      ['calendar-note', ''],
    ]) {
      const details = document.createElement('details');
      details.className = detailsClass;
      const summary = document.createElement('summary');
      summary.className = summaryClass;
      summary.textContent = 'Sektion med lång rubrik';
      details.append(summary, document.createTextNode('Innehåll'));
      root.append(details);
    }
    document.body.prepend(root);
  });
  const summaries = page.locator('#disclosure-fixture summary');
  for (const summary of await summaries.all()) {
    const geometry = () => summary.evaluate(node => {
      const arrow = getComputedStyle(node, '::after');
      return { right: node.getBoundingClientRect().right, inset: arrow.insetInlineEnd, rotate: arrow.rotate, content: arrow.content };
    });
    const closed = await geometry();
    expect(closed.content).toBe('""');
    expect(closed.rotate).toBe('225deg');
    expect(parseFloat(closed.inset)).toBeLessThan(20);
    await summary.press('Enter');
    await expect.poll(async () => (await geometry()).rotate).toBe('45deg');
    const open = await geometry();
    expect(open.right).toBeCloseTo(closed.right);
    expect(open.inset).toBe(closed.inset);
    await summary.press('Enter');
    await expect.poll(async () => (await geometry()).rotate).toBe('225deg');
  }
});
