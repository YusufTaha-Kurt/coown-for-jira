import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/core/cascade.js';

const done = { key: 'done' };
const statusEvent = (extra = {}) => ({
  issue: { id: 10001 },
  atlassianId: 'alice',
  changelog: { items: [{ field: 'status', fieldId: 'status' }] },
  ...extra,
});

/** tree: { parentId: [childIds] } -> a fetchOpenChildren function that respects the limit */
const fetcher = (tree, calls = []) => async (parentIds, limit) => {
  calls.push([...parentIds]);
  return parentIds.flatMap((p) => (tree[p] || []).map((id) => ({ id, key: `K-${id}` }))).slice(0, limit);
};

test("cascadeRequest accepts only other people's status changes with a known actor", () => {
  assert.deepEqual(C.cascadeRequest(statusEvent()), { issueId: '10001', actorId: 'alice' });
  assert.equal(C.cascadeRequest(statusEvent({ selfGenerated: true })), null);
  assert.equal(C.cascadeRequest(statusEvent({ changelog: { items: [{ field: 'summary' }] } })), null);
  assert.equal(C.cascadeRequest(statusEvent({ changelog: undefined })), null);
  assert.equal(C.cascadeRequest(statusEvent({ atlassianId: undefined })), null, 'no actor, no permission check, no action');
  assert.equal(C.cascadeRequest(undefined), null);
});

test('descendants are collected breadth-first and processed deepest first', async () => {
  const calls = [];
  const { items, truncated } = await C.collectDescendants('1', fetcher({ 1: ['2', '3'], 2: ['4'], 3: ['5'], 4: ['6'] }, calls));
  assert.deepEqual(items.map((i) => [i.id, i.depth]), [['2', 1], ['3', 1], ['4', 2], ['5', 2], ['6', 3]]);
  assert.deepEqual(calls, [['1'], ['2', '3'], ['4', '5']]);
  assert.equal(truncated, false);
  assert.deepEqual(C.deepestFirst(items).map((i) => i.id), ['6', '4', '5', '2', '3']);
});

test('traversal stops at the depth limit', async () => {
  const { items } = await C.collectDescendants('1', fetcher({ 1: ['2'], 2: ['3'], 3: ['4'], 4: ['5'] }));
  assert.deepEqual(items.map((i) => i.id), ['2', '3', '4']);
  assert.equal(C.MAX_DEPTH, 3);
});

test('traversal stops at the item limit and says so', async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => String(i + 2));
  assert.equal(C.MAX_ITEMS, 200);
  const over = await C.collectDescendants('1', fetcher({ 1: many(250) }));
  assert.equal(over.items.length, 200);
  assert.equal(over.truncated, true);
  const exact = await C.collectDescendants('1', fetcher({ 1: many(200) }));
  assert.equal(exact.items.length, 200);
  assert.equal(exact.truncated, false);
  const split = await C.collectDescendants('1', fetcher({ 1: ['2', '3'], 2: ['4', '5'] }), { maxItems: 3 });
  assert.deepEqual(split.items.map((i) => i.id), ['2', '3', '4']);
  assert.equal(split.truncated, true);
});

test('a cycle or repeated child never loops or counts twice', async () => {
  const { items } = await C.collectDescendants(1, fetcher({ 1: ['2', '2'], 2: ['1', '3'] }));
  assert.deepEqual(items.map((i) => i.id), ['2', '3']);
});

test('only a person who may view and transition an item gets it closed', () => {
  assert.equal(C.accessProblem({ canView: true, canTransition: true }), null);
  assert.deepEqual(C.accessProblem({ canView: false, canTransition: true }), { outcome: 'hidden' });
  assert.equal(C.accessProblem({ canView: true, canTransition: false }).outcome, 'skipped');
  assert.deepEqual(C.accessProblem({ canView: true, canTransition: null }), { outcome: 'skipped', reason: 'permission check failed' });
  assert.deepEqual(C.accessProblem({ canView: null, canTransition: false }), { outcome: 'unchecked' });
});

test('transition choice prefers the parent status name, else the first done one', () => {
  const t = (id, name, category = done) => ({ id, to: { name, statusCategory: category } });
  const list = [t('1', 'In Progress', { key: 'indeterminate' }), t('2', 'Cancelled'), t('3', 'Done')];
  assert.equal(C.chooseDoneTransition(list, 'done').transition.id, '3');
  assert.equal(C.chooseDoneTransition(list, 'Released').transition.id, '2');
  assert.match(C.chooseDoneTransition([list[0]], 'Done').reason, /no transition/);
  assert.match(C.chooseDoneTransition([], 'Done').reason, /no transition/);
});

test('a transition that needs screen fields is skipped, not replaced by another one', () => {
  const fields = {
    resolution: { required: true, name: 'Resolution' },
    comment: { required: false },
    x: { required: true, hasDefaultValue: true },
  };
  const list = [
    { id: '1', to: { name: 'Cancelled', statusCategory: done } },
    { id: '2', to: { name: 'Done', statusCategory: done }, fields },
  ];
  assert.match(C.chooseDoneTransition(list, 'Done').reason, /Resolution/);
  delete fields.resolution;
  assert.equal(C.chooseDoneTransition(list, 'Done').transition.id, '2', 'fields with a default value do not block');
});

test('Jira error bodies become short readable text', () => {
  assert.equal(C.jiraErrorText('{"errorMessages":["CoOwn: 50% done"],"errors":{}}'), 'CoOwn: 50% done');
  assert.equal(C.jiraErrorText('{"errorMessages":[],"errors":{"resolution":"is required"}}'), 'is required');
  assert.equal(C.jiraErrorText('<html>', 'Jira error 502'), 'Jira error 502');
  assert.equal(C.jiraErrorText(JSON.stringify({ errorMessages: ['x'.repeat(500)] })).length, 200);
});

const flat = (node) => (node.text ? node.text : (node.content || []).map(flat).join('\n'));

test('the comment lists closed keys and the reason for every item left open', () => {
  const summary = C.summarize([
    { key: 'A-2', outcome: 'closed' },
    { key: 'A-3', outcome: 'closed' },
    { key: 'A-4', outcome: 'failed', reason: 'still working: BOB' },
    { key: 'A-5', outcome: 'skipped', reason: 'no way' },
    { key: 'A-6', outcome: 'hidden' },
    { key: 'A-7', outcome: 'unchecked' },
  ]);
  assert.deepEqual(summary, {
    closed: ['A-2', 'A-3'],
    skipped: [{ key: 'A-5', reason: 'no way' }],
    failed: [{ key: 'A-4', reason: 'still working: BOB' }],
    hidden: 1,
    unchecked: 1,
  });
  const doc = C.cascadeComment({ parentKey: 'A-1', statusName: 'Done', summary });
  assert.equal(doc.type, 'doc');
  const text = flat(doc);
  assert.match(text, /A-1 moved to Done, so 2 open child items closed too: A-2, A-3\./);
  assert.match(text, /Not closed \(2\)/);
  assert.match(text, /A-4: still working: BOB/);
  assert.match(text, /A-5: no way/);
  assert.match(text, /1 more not closed: the person who moved A-1 cannot view them/);
  assert.match(text, /1 more not closed: permission check failed/);
  assert.doesNotMatch(text, /A-[67]/, 'keys of items the actor cannot view are not revealed');
});

test('the comment handles nothing closed, one closed, long lists and truncation', () => {
  const comment = (results, extra) =>
    C.cascadeComment({ parentKey: 'A-1', statusName: 'Done', summary: C.summarize(results), ...extra });
  assert.match(flat(comment([{ key: 'A-2', outcome: 'skipped', reason: 'r' }])), /no open child item could be closed/);
  const one = comment([{ key: 'A-2', outcome: 'closed' }]);
  assert.match(flat(one), /1 open child item closed too/);
  assert.equal(one.content.length, 1);
  const lots = Array.from({ length: 60 }, (_, i) => ({ key: `A-${i}`, outcome: 'failed', reason: 'x'.repeat(200) }));
  const long = flat(comment(lots, { truncated: true }));
  assert.match(long, /and 10 more/);
  assert.match(long, /Only the first 200/);
  assert.ok(long.length < 32767, 'fits in a Jira comment');
});
