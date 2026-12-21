import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBypass, bypassValid, BYPASS_TTL_MS } from '../src/core/bypass.js';
import { cascadeComment } from '../src/core/cascade.js';

test('a bypass lives for two minutes and needs an actor', () => {
  const now = 1_000_000;
  const b = makeBypass('alice', 'DEMO-1', now);
  assert.deepEqual(b, { actor: 'alice', parent: 'DEMO-1', expires: now + BYPASS_TTL_MS });
  assert.equal(bypassValid(b, now + BYPASS_TTL_MS - 1), true);
  assert.equal(bypassValid(b, now + BYPASS_TTL_MS), false);
  assert.equal(bypassValid(null, now), false);
  assert.equal(bypassValid({ expires: now + 5 }, now), false);
});

test('the force close comment names the admin and the unfinished co-owners', () => {
  const doc = cascadeComment({
    parentKey: 'DEMO-1',
    statusName: 'Done',
    summary: { closed: ['DEMO-2', 'DEMO-3'], skipped: [], failed: [], hidden: 0, unchecked: 0 },
    force: { adminName: 'Ayşe', forced: [{ key: 'DEMO-2', names: ['Bob', 'Carol'] }] },
  });
  const text = JSON.stringify(doc);
  assert.match(text, /Closed by project admin Ayşe \(admin force close\): 2 child items: DEMO-2, DEMO-3/);
  assert.match(text, /Including 1 that still had unfinished co-owner work: DEMO-2 \(Bob, Carol\)/);
});
