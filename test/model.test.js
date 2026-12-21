import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/core/model.js';

const NOW = '2026-12-13T10:00:00.000Z';
const base = () => M.setResponsible(M.emptyTeam(), 'alice', NOW);

test('responsible person is first and owns 100% alone', () => {
  const t = base();
  assert.equal(t.responsible, 'alice');
  assert.deepEqual(t.members.map((m) => [m.accountId, m.role, m.share]), [['alice', 'responsible', 100]]);
});

test('adding contributors rebalances shares to 100; reviewers get no share', () => {
  let t = M.addMember(base(), 'bob', 'contributor', NOW);
  t = M.addMember(t, 'carol', 'contributor', NOW);
  t = M.addMember(t, 'dave', 'reviewer', NOW);
  const shares = Object.fromEntries(t.members.map((m) => [m.accountId, m.share]));
  assert.deepEqual(shares, { alice: 34, bob: 33, carol: 33, dave: 0 });
});

test('duplicates, bad roles and too many members are rejected', () => {
  const t = M.addMember(base(), 'bob', 'contributor', NOW);
  assert.throws(() => M.addMember(t, 'bob', 'contributor', NOW), { code: 'DUPLICATE' });
  assert.throws(() => M.addMember(t, 'x', 'owner', NOW), { code: 'BAD_ROLE' });
  let big = base();
  for (let i = 1; i < M.MAX_MEMBERS; i++) big = M.addMember(big, `u${i}`, 'contributor', NOW);
  assert.throws(() => M.addMember(big, 'one-more', 'contributor', NOW), { code: 'TOO_MANY' });
});

test('weighted progress and the completion gate', () => {
  let t = M.addMember(base(), 'bob', 'contributor', NOW);
  t = M.setShares(t, { alice: 75, bob: 25 });
  t = M.setProgress(t, 'alice', 100);
  assert.equal(M.teamProgress(t), 75);
  assert.equal(M.completionState(t).complete, false);
  assert.deepEqual(M.completionState(t).pending, ['bob']);
  t = M.setProgress(t, 'bob', 100);
  assert.equal(M.completionState(t).complete, true);

  t = M.addMember(t, 'rev', 'reviewer', NOW);
  const s = M.completionState(t);
  assert.equal(s.complete, false);
  assert.equal(s.needsReview, true);
  t = M.setApproval(t, 'rev', true);
  assert.equal(M.completionState(t).complete, true);
});

test('items without a team are never blocked', () => {
  assert.equal(M.completionState(M.emptyTeam()).complete, true);
});

test('shares must cover every worker and add up to 100', () => {
  const t = M.addMember(base(), 'bob', 'contributor', NOW);
  assert.throws(() => M.setShares(t, { alice: 50, bob: 40 }), { code: 'BAD_SHARES' });
  assert.throws(() => M.setShares(t, { alice: 100 }), { code: 'BAD_SHARES' });
  assert.equal(M.findMember(M.setShares(t, { alice: 60, bob: 40 }), 'bob').share, 40);
});

test('changing responsible keeps the old one as contributor', () => {
  let t = M.addMember(base(), 'bob', 'contributor', NOW);
  t = M.setResponsible(t, 'bob', NOW);
  assert.equal(t.responsible, 'bob');
  assert.equal(t.members[0].accountId, 'bob');
  assert.equal(M.findMember(t, 'alice').role, 'contributor');
  // a brand-new responsible person is added and shares rebalance
  t = M.setResponsible(t, 'erin', NOW);
  assert.equal(t.members.length, 3);
  assert.equal(M.workers(t).reduce((s, m) => s + m.share, 0), 100);
  // clearing the Jira assignee demotes the responsible person
  t = M.setResponsible(t, null, NOW);
  assert.equal(t.responsible, null);
  assert.equal(t.members.some((m) => m.role === 'responsible'), false);
});

test('responsible person cannot be removed or have role changed directly', () => {
  const t = M.addMember(base(), 'bob', 'contributor', NOW);
  assert.throws(() => M.removeMember(t, 'alice'), { code: 'IS_RESPONSIBLE' });
  assert.throws(() => M.changeRole(t, 'alice', 'reviewer'), { code: 'IS_RESPONSIBLE' });
});

test('reviewers cannot report progress; non-reviewers cannot approve', () => {
  let t = M.addMember(base(), 'rev', 'reviewer', NOW);
  assert.throws(() => M.setProgress(t, 'rev', 50), { code: 'IS_REVIEWER' });
  assert.throws(() => M.setApproval(t, 'alice', true), { code: 'NOT_REVIEWER' });
});

test('progress is clamped and notes are capped', () => {
  const t = M.setProgress(base(), 'alice', 140, 'x'.repeat(500));
  const a = M.findMember(t, 'alice');
  assert.equal(a.progress, 100);
  assert.equal(a.note.length, 280);
});

test('issue property mirror holds search fields only', () => {
  let t = M.addMember(base(), 'bob', 'contributor', NOW);
  t = M.addMember(t, 'rev', 'reviewer', NOW);
  assert.deepEqual(M.toIssueProperty(t), {
    members: ['alice', 'bob', 'rev'],
    contributors: ['bob'],
    reviewers: ['rev'],
    responsible: 'alice',
    memberCount: 3,
    progress: 0,
    complete: 'no',
  });
});
