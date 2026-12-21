import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bulkRequest, pickTransition, resultLine, BULK_LIMIT } from '../src/core/bulk.js';
import { issueCompletion, projectCompletion, pct } from '../src/core/completion.js';

const t = (id, name, to, cat, fields = {}) => ({ id, name, to: { name: to, statusCategory: { key: cat } }, fields });

test('pickTransition prefers the status named like the target, then the transition name', () => {
  const list = [t('1', 'Send to QA', 'QA', 'indeterminate'), t('2', 'Go', 'In Progress', 'indeterminate'), t('3', 'Finish', 'Done', 'done')];
  assert.equal(pickTransition(list, 'progress').transition.id, '2');
  assert.equal(pickTransition(list, 'done').transition.id, '3');
  assert.equal(pickTransition([t('9', 'Tamamlandı', 'Kapalı', 'done'), t('8', 'x', 'Arşiv', 'done')].reverse(), 'done').transition.id, '9');
  assert.equal(pickTransition([t('1', 'Review', 'Review', 'indeterminate')], 'progress').transition.id, '1', 'falls back to the first');
});

test('pickTransition reports a missing transition and required screen fields', () => {
  assert.deepEqual(pickTransition([t('1', 'Back', 'To Do', 'new')], 'done'), { reason: 'no transition' });
  const screen = t('3', 'Resolve', 'Done', 'done', { resolution: { required: true, name: 'Resolution' }, labels: { required: false } });
  assert.match(pickTransition([screen], 'done').reason, /Resolution/);
  screen.fields.resolution.hasDefaultValue = true;
  assert.equal(pickTransition([screen], 'done').transition.id, '3');
});

test('bulkRequest dedupes, uppercases and enforces the limit', () => {
  assert.deepEqual(bulkRequest(['demo-1', 'DEMO-1', ' DEMO-2 '], 'done').keys, ['DEMO-1', 'DEMO-2']);
  assert.equal(bulkRequest(Array.from({ length: BULK_LIMIT }, (_, i) => `A-${i}`), 'progress').keys.length, 50);
  assert.throws(() => bulkRequest(Array.from({ length: 51 }, (_, i) => `A-${i}`), 'done'), /at most 50/);
  assert.throws(() => bulkRequest([], 'done'), /at least one/);
  assert.throws(() => bulkRequest(['DEMO-1'], 'closed'), /In progress or Done/);
  assert.throws(() => bulkRequest(['DROP TABLE'], 'done'), /not a work item key/);
});

test('resultLine', () => {
  assert.equal(resultLine({ key: 'DEMO-4', outcome: 'changed', status: 'Tamam' }), 'DEMO-4 → Tamam ✓');
  assert.equal(resultLine({ key: 'DEMO-2', outcome: 'failed', reason: 'CoOwn: x' }), 'DEMO-2 ✗ CoOwn: x');
});

test('issueCompletion picks children, then CoOwn progress, then status', () => {
  assert.equal(issueCompletion({ isDone: false, descendants: { total: 4, done: 3 }, teamProgress: 10 }).overallPercent, 75);
  const solo = issueCompletion({ isDone: false, descendants: { total: 0, done: 0 }, teamProgress: 45 });
  assert.equal(solo.overallPercent, 45);
  assert.equal(solo.childItems.percent, null);
  assert.equal(issueCompletion({ isDone: true, descendants: { total: 0, done: 0 }, teamProgress: null }).overallPercent, 100);
  assert.equal(issueCompletion({ isDone: false, descendants: { total: 0, done: 0 }, teamProgress: null }).overallPercent, 0);
});

test('projectCompletion and pct', () => {
  assert.equal(pct(1, 3), 33);
  assert.equal(pct(2, 3), 67);
  assert.equal(pct(0, 0), null);
  const p = projectCompletion({ topLevel: { total: 4, done: 1 }, all: { total: 10, done: 5 }, teamProgresses: [50, 100, 0] });
  assert.equal(p.overallPercent, 25);
  assert.equal(p.allWorkItems.percent, 50);
  assert.deepEqual(p.coown, { itemsWithTeam: 3, averageProgressPercent: 50 });
  assert.equal(projectCompletion({ topLevel: { total: 0, done: 0 }, all: { total: 0, done: 0 } }).overallPercent, 0);
});
