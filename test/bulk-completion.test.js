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
  for (const bad of [undefined, null, '', 'constructor', 'toString']) assert.throws(() => bulkRequest(['DEMO-1'], bad), /In progress or Done/);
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

// ---------- Completion log helpers ----------
import { statusChange, transitionKind, methodFor, makeMark, pushIndex, viewIndex, DONE_INDEX_MAX } from '../src/core/donelog.js';

test('statusChange reads the status item and ignores the rest', () => {
  const ev = (items, extra = {}) => ({ issue: { id: '1' }, changelog: { items }, ...extra });
  assert.deepEqual(statusChange(ev([{ field: 'status', fieldId: 'status', from: '1', fromString: 'To Do', to: '3', toString: 'Done' }])), {
    fromId: '1', toId: '3', fromName: 'To Do', toName: 'Done',
  });
  assert.equal(statusChange(ev([{ field: 'summary', fieldId: 'summary' }])), null);
  assert.equal(statusChange(ev([{ fieldId: 'status', from: '3', to: '3' }])), null);
  assert.equal(statusChange(ev([{ fieldId: 'status', from: '1', to: '3' }], { selfGenerated: true })), null);
});

test('transitionKind', () => {
  assert.equal(transitionKind('indeterminate', 'done'), 'completed');
  assert.equal(transitionKind(undefined, 'done'), 'completed');
  assert.equal(transitionKind('done', 'new'), 'reopened');
  assert.equal(transitionKind('new', 'indeterminate'), null);
  assert.equal(transitionKind('done', 'done'), null);
});

test('methodFor uses a live CoOwn mark, else the account type', () => {
  const now = 1000;
  assert.deepEqual(methodFor({ mark: makeMark('bulk', 'alice', true, now), actorId: 'alice', accountType: 'atlassian', now }), { method: 'bulk', actor: 'alice', skip: true });
  assert.deepEqual(methodFor({ mark: makeMark('admin_force', 'bob', false, now), actorId: 'bob', now }), { method: 'admin_force', actor: 'bob', skip: false });
  assert.equal(methodFor({ mark: makeMark('bulk', 'a', true, 0), actorId: 'alice', accountType: 'atlassian', now: 10 ** 9 }).method, 'manual', 'an expired mark is ignored');
  assert.equal(methodFor({ actorId: 'bot', accountType: 'app', now }).method, 'automation');
  assert.equal(methodFor({ actorId: undefined, now }).method, 'automation');
});

test('pushIndex keeps the newest 500 and viewIndex filters', () => {
  let list = [];
  for (let i = 0; i < DONE_INDEX_MAX + 20; i += 1) list = pushIndex(list, { issueId: String(i % 3), n: i, kind: i % 2 ? 'reopened' : 'completed' });
  assert.equal(list.length, 500);
  assert.equal(list[0].n, 519);
  assert.equal(list.at(-1).n, 20);
  const seen = viewIndex(list, { kind: 'completed', visibleIds: new Set(['0']), limit: 5 });
  assert.equal(seen.length, 5);
  assert.ok(seen.every((e) => e.issueId === '0' && e.kind === 'completed'));
});
