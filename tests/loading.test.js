import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackLoading } from '../dist/loading.js';

test('foreground loading stays visible until all overlapping operations have settled, including failures', async () => {
  const indicator = { hidden: true };
  const existing = globalThis.document;
  globalThis.document = { querySelector(selector) {
    assert.equal(selector, '#request-loading');
    return indicator;
  }};
  try {
    let finish;
    let fail;
    const first = trackLoading(new Promise(resolve => { finish = resolve; }));
    const second = trackLoading(new Promise((_, reject) => { fail = reject; }));
    assert.equal(indicator.hidden, false);
    finish('done');
    assert.equal(await first, 'done');
    assert.equal(indicator.hidden, false);
    const rejected = assert.rejects(second, /failure/);
    fail(new Error('failure'));
    await rejected;
    assert.equal(indicator.hidden, true);
  } finally {
    if (existing === undefined) delete globalThis.document;
    else globalThis.document = existing;
  }
});
