import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isActivePerson, isSuggestable, looksLikeBot } from '../src/core/insights.js';
import { makeEntry, verifyChain, GENESIS } from '../src/core/audit.js';
import { aggregateWorkload, rankCandidates } from '../src/core/insights.js';

function chain(n) {
  const out = [];
  let head = null;
  for (let i = 0; i < n; i++) {
    const e = makeEntry(head, { at: `t${i}`, actor: 'alice', action: 'setProgress', target: 'alice', details: { progress: i * 10 } });
    out.push(e);
    head = { seq: e.seq, hash: e.hash };
  }
  return { entries: out, head };
}

test('a fresh chain verifies', () => {
  const { entries, head } = chain(5);
  assert.equal(entries[0].prev, GENESIS);
  assert.deepEqual(verifyChain(entries, head), { ok: true, checked: 5, brokenAt: null });
});

test('editing an entry is detected', () => {
  const { entries, head } = chain(5);
  entries[2] = { ...entries[2], details: { progress: 100 } };
  assert.equal(verifyChain(entries, head).brokenAt, 3);
});

test('re-hashing an edited entry still breaks the next link', () => {
  const { entries, head } = chain(5);
  const forged = makeEntry({ seq: 2, hash: entries[1].hash }, { at: 't2', actor: 'mallory', action: 'approve' });
  entries[2] = forged;
  assert.equal(verifyChain(entries, head).brokenAt, 4);
});

test('deleting from the middle or the end is detected', () => {
  const a = chain(5);
  a.entries.splice(1, 1);
  assert.equal(verifyChain(a.entries, a.head).ok, false);
  const b = chain(5);
  b.entries.pop();
  assert.equal(verifyChain(b.entries, b.head).ok, false);
});

test('workload sums remaining share per person', () => {
  const issues = [
    {
      key: 'A-1',
      team: {
        members: [
          { accountId: 'alice', role: 'responsible', share: 50, progress: 50 },
          { accountId: 'bob', role: 'contributor', share: 50, progress: 0 },
          { accountId: 'rev', role: 'reviewer', share: 0, progress: 0, approved: false },
        ],
      },
    },
    { key: 'A-2', team: { members: [{ accountId: 'bob', role: 'responsible', share: 100, progress: 80 }] } },
  ];
  const w = aggregateWorkload(issues);
  const bob = w.find((p) => p.accountId === 'bob');
  const alice = w.find((p) => p.accountId === 'alice');
  const rev = w.find((p) => p.accountId === 'rev');
  assert.equal(bob.remainingLoad, 70); // 50 + 20
  assert.equal(bob.responsibleFor, 1);
  assert.equal(alice.remainingLoad, 25);
  assert.equal(rev.reviewing, 1);
  assert.equal(w[0].accountId, 'bob'); // highest load first
});

test('candidates are ranked by similar work and penalised by load; team members excluded', () => {
  const ranked = rankCandidates({
    candidates: ['alice', 'bob', 'carol', 'dave'],
    history: [
      { assignee: 'bob', labels: ['payments'], components: ['API'] },
      { assignee: 'bob', labels: ['payments'], components: [] },
      { assignee: 'carol', labels: ['ui'], components: [] },
      { assignee: 'dave', labels: ['payments'], components: ['API'] },
    ],
    load: { bob: 200, dave: 0 },
    target: { labels: ['payments'], components: ['API'] },
    exclude: ['alice'],
  });
  assert.equal(ranked.some((r) => r.accountId === 'alice'), false);
  assert.equal(ranked[0].accountId, 'dave'); // similar work, no load
  assert.ok(ranked[0].reasons[0].includes('payments'));
  assert.equal(ranked.length, 3);
});

test('only active human accounts count as people', () => {
  assert.equal(isActivePerson({ accountType: 'atlassian', active: true }), true);
  assert.equal(isActivePerson({ accountType: 'atlassian' }), true);
  assert.equal(isActivePerson({ accountType: 'atlassian', active: false }), false);
  assert.equal(isActivePerson({ accountType: 'app', active: true }), false);
  assert.equal(isActivePerson({ accountType: 'customer', active: true }), false);
  assert.equal(isActivePerson(undefined), false);
});

test('bot accounts are recognised by name without catching people', () => {
  for (const displayName of ['config-fy26-bot', 'Deploy_Bot', 'renovate[bot]', 'bot-release', ' ci.bot ']) {
    assert.equal(looksLikeBot({ displayName }), true, displayName);
  }
  for (const displayName of ['Alice Abbott', 'Jan Bot', 'Botan Kaya', 'Talbot', '', undefined]) {
    assert.equal(looksLikeBot({ displayName }), false, String(displayName));
  }
});

test('Atlassian integration accounts are not suggested even with accountType atlassian', () => {
  for (const displayName of ['OneAtlassian Bitbucket', 'Statuspage for Jira', 'Automation for Jira', 'Jira Outlook', 'GitHub for Jira', 'Slack integration', 'Trello']) {
    assert.equal(looksLikeBot({ displayName }), true, displayName);
    assert.equal(isSuggestable({ accountType: 'atlassian', active: true, displayName }), false, displayName);
  }
  for (const displayName of ['Max Taylor', 'Ryan Lee', 'Abdullah KILIÇ', 'Jiran Park', 'Loomis Grant']) {
    assert.equal(isSuggestable({ accountType: 'atlassian', active: true, displayName }), true, displayName);
  }
  assert.equal(isSuggestable({ accountType: 'app', active: true, displayName: 'Max Taylor' }), false);
  assert.equal(isSuggestable({ accountType: 'customer', active: true, displayName: 'Max Taylor' }), false);
  assert.equal(isSuggestable({ accountType: 'atlassian', active: false, displayName: 'Max Taylor' }), false);
});

test('integration accounts with a number after the product name are not suggested', () => {
  for (const displayName of ['OneAtlassian Bitbucket0', 'OneAtlassian Bitbucket12', 'Jira Automation 2', 'Automation2 for Jira', 'Compass']) {
    assert.equal(isSuggestable({ accountType: 'atlassian', active: true, displayName }), false, displayName);
  }
  for (const displayName of ['Abbot Lee', 'Robotham', 'Jiran Park', 'Loomis Grant', 'Compassi Ada']) {
    assert.equal(isSuggestable({ accountType: 'atlassian', active: true, displayName }), true, displayName);
  }
  for (const accountType of ['app', 'customer', undefined]) {
    assert.equal(isSuggestable({ accountType, active: true, displayName: 'Abbot Lee' }), false, String(accountType));
  }
});
