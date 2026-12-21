// Service-level tests with a fake Jira and fake Forge storage.
// Run with: node --test --experimental-test-module-mocks test/service.test.js
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// ---------- fake world ----------
const world = {
  perms: {}, // actorId -> { BROWSE_PROJECTS, EDIT_ISSUES, ASSIGN_ISSUES }
  viewers: new Set(), // accountIds that can view ISSUE
  assignee: null,
  property: null,
  notified: [],
  assigneeFails: false,
  actingAs: null,
};
const store = new Map();

function response(status, body) {
  return { status, ok: status < 400, text: async () => (body === undefined ? '' : JSON.stringify(body)) };
}

function handle(as, path, init = {}) {
  const url = new URL(path, 'https://x');
  const p = url.pathname;
  if (p === '/rest/api/3/mypermissions') {
    const mine = world.perms[world.actingAs] || {};
    const permissions = Object.fromEntries(
      ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'ASSIGN_ISSUES'].map((k) => [k, { havePermission: !!mine[k] }]),
    );
    return response(200, { permissions });
  }
  if (p === '/rest/api/3/issue/10001' && (!init.method || init.method === 'GET')) {
    return response(200, { id: '10001', key: 'DEMO-1', fields: { summary: 'Checkout bug', assignee: world.assignee ? { accountId: world.assignee } : null } });
  }
  if (p === '/rest/api/3/user/viewissue/search') {
    const id = url.searchParams.get('accountId');
    return response(200, world.viewers.has(id) ? [{ accountId: id, active: true }] : []);
  }
  if (p === '/rest/api/3/issue/10001/assignee') {
    if (world.assigneeFails) return response(400, { errorMessages: ['not assignable'] });
    world.assignee = JSON.parse(init.body).accountId;
    return response(204);
  }
  if (p === '/rest/api/3/issue/10001/properties/coown') {
    world.property = JSON.parse(init.body);
    return response(200, {});
  }
  if (p === '/rest/api/3/issue/10001/notify') {
    world.notified.push(...JSON.parse(init.body).to.users.map((u) => u.accountId));
    return response(204);
  }
  if (p === '/rest/api/3/user') return response(200, { displayName: url.searchParams.get('accountId').toUpperCase() });
  throw new Error(`unexpected ${as} ${init.method || 'GET'} ${path}`);
}

const route = (strings, ...values) => strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(values[i]) : ''), '');
mock.module('@forge/api', {
  defaultExport: {
    asUser: () => ({ requestJira: async (path, init) => handle('user', path, init) }),
    asApp: () => ({ requestJira: async (path, init) => handle('app', path, init) }),
  },
  namedExports: { route, getAppContext: () => ({ environmentAri: { environmentId: 'env-dev' } }) },
});
mock.module('@forge/events', { namedExports: { Queue: class { async push() {} } } });
mock.module('@forge/kvs', {
  namedExports: {
    kvs: {
      get: async (k) => (store.has(k) ? structuredClone(store.get(k)) : undefined),
      set: async (k, v) => void store.set(k, structuredClone(v)),
      query: () => {
        let prefix = '';
        const q = {
          where: (_p, c) => ((prefix = c.prefix), q),
          limit: () => q,
          cursor: () => q,
          getMany: async () => ({ results: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) }),
        };
        return q;
      },
    },
    WhereConditions: { beginsWith: (prefix) => ({ prefix }) },
  },
});

mock.module('@forge/resolver', {
  defaultExport: class {
    constructor() { this.defs = {}; }
    define(name, fn) { this.defs[name] = fn; }
    getDefinitions() { return this.defs; }
  },
});

const service = await import('../src/service.js');
const { readAudit } = await import('../src/store.js');
const { validateCompletion } = await import('../src/index.js');

const ISSUE = { issueId: '10001', issueKey: 'DEMO-1' };
const editor = { BROWSE_PROJECTS: true, EDIT_ISSUES: true, ASSIGN_ISSUES: true };
const viewerOnly = { BROWSE_PROJECTS: true };

function as(actorId) {
  world.actingAs = actorId;
  return (op) => service.applyChange({ ...ISSUE, actorId, op });
}

beforeEach(() => {
  store.clear();
  Object.assign(world, { perms: { alice: editor, bob: viewerOnly, carol: viewerOnly, eve: {} }, viewers: new Set(['alice', 'bob', 'carol']), assignee: 'alice', property: null, notified: [], assigneeFails: false });
});

test('first change seeds the Jira assignee as responsible and adds a contributor', async () => {
  const v = await as('alice')({ type: 'add', accountId: 'bob', role: 'contributor' });
  assert.deepEqual(v.team.members.map((m) => [m.accountId, m.role]), [['alice', 'responsible'], ['bob', 'contributor']]);
  assert.deepEqual(world.property.members, ['alice', 'bob']);
  assert.deepEqual(world.notified, ['bob']);
});

test('people who cannot view the issue are refused, and the attempt is audited', async () => {
  await assert.rejects(as('alice')({ type: 'add', accountId: 'mallory' }), { code: 'TARGET_NO_ACCESS' });
  const { entries, verification } = await readAudit('10001');
  assert.equal(entries[0].action, 'add_blocked');
  assert.equal(entries[0].target, 'mallory');
  assert.equal(verification.ok, true);
  assert.equal(world.notified.length, 0, 'no notification may leak to them');
});

test('users without Edit permission cannot change the team', async () => {
  await assert.rejects(as('bob')({ type: 'add', accountId: 'carol' }), { code: 'FORBIDDEN' });
});

test('users who cannot view the issue get nothing', async () => {
  world.actingAs = 'eve';
  await assert.rejects(service.buildView('10001', 'eve'), { code: 'NO_ACCESS' });
});

test('you can only report your own progress and give your own approval', async () => {
  await as('alice')({ type: 'add', accountId: 'bob' });
  await assert.rejects(as('alice')({ type: 'setProgress', accountId: 'bob', progress: 100 }), { code: 'FORBIDDEN' });
  const v = await as('bob')({ type: 'setProgress', progress: 40, note: 'API done' });
  assert.equal(v.team.members.find((m) => m.accountId === 'bob').progress, 40);
  await assert.rejects(as('bob')({ type: 'setApproval', approved: true }), { code: 'NOT_REVIEWER' });
});

test('a contributor may leave the team without edit permission', async () => {
  await as('alice')({ type: 'add', accountId: 'bob' });
  const v = await as('bob')({ type: 'remove', accountId: 'bob' });
  assert.equal(v.team.members.length, 1);
});

test('stale versions are rejected (no silent overwrite)', async () => {
  const v1 = await as('alice')({ type: 'add', accountId: 'bob' });
  await as('alice')({ type: 'add', accountId: 'carol', version: v1.team.version });
  await assert.rejects(as('alice')({ type: 'remove', accountId: 'carol', version: v1.team.version }), { code: 'CONFLICT' });
});

test('making someone responsible updates the Jira assignee; failures roll back', async () => {
  await as('alice')({ type: 'add', accountId: 'bob' });
  const v = await as('alice')({ type: 'setResponsible', accountId: 'bob' });
  assert.equal(world.assignee, 'bob');
  assert.equal(v.team.responsible, 'bob');

  world.assigneeFails = true;
  await assert.rejects(as('alice')({ type: 'setResponsible', accountId: 'carol' }), { code: 'ASSIGN_FAILED' });
  const after = await service.buildView('10001', 'alice');
  assert.equal(after.team.responsible, 'bob');
  assert.equal(after.team.members.some((m) => m.accountId === 'carol'), false);
});

test('assignee changed in Jira is synced; our own change is a no-op', async () => {
  await as('alice')({ type: 'add', accountId: 'bob' });
  assert.equal(await service.syncFromAssignee('10001', 'alice', 'x'), null); // already in sync
  const t = await service.syncFromAssignee('10001', 'carol', 'x');
  assert.equal(t.responsible, 'carol');
  assert.equal(world.property.responsible, 'carol');
});

test('workflow validator blocks Done until everyone finished', async () => {
  assert.ok(validateCompletion, 'validator exported');
  assert.deepEqual(await validateCompletion({ issue: { id: '10001' } }), { result: true }); // no team
  await as('alice')({ type: 'add', accountId: 'bob' });
  await as('alice')({ type: 'setProgress', progress: 100 });
  const blocked = await validateCompletion({ issue: { id: '10001' } });
  assert.equal(blocked.result, false);
  assert.match(blocked.errorMessage, /BOB/);
  await as('bob')({ type: 'setProgress', progress: 100 });
  assert.equal((await validateCompletion({ issue: { id: '10001' } })).result, true);
});

test('the audit trail stays verifiable after many changes', async () => {
  await as('alice')({ type: 'add', accountId: 'bob' });
  await as('alice')({ type: 'add', accountId: 'carol', role: 'reviewer' });
  await as('bob')({ type: 'setProgress', progress: 50 });
  await as('carol')({ type: 'setApproval', approved: true });
  const { entries, verification } = await readAudit('10001');
  assert.equal(entries.length, 4);
  assert.equal(verification.ok, true);
  // tamper with storage directly
  const key = [...store.keys()].find((k) => k.startsWith('audit:10001:') && k.endsWith('2'));
  store.set(key, { ...store.get(key), actor: 'mallory' });
  assert.equal((await readAudit('10001')).verification.ok, false);
});
