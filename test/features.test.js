// Resolver- and handler-level tests for cascade complete, project settings and mini notes.
// Everything goes through src/index.js with a fake Jira and fake Forge storage.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const TODO = { name: 'To Do', statusCategory: { key: 'new' } };
const DONE = { name: 'Done', statusCategory: { key: 'done' } };
const PROJECT = { id: '500', key: 'DEMO' };
const NOTE = 'customfield_77';

let world;
let queue = [];
const store = new Map();

const response = (status, body) => ({ status, ok: status < 400, text: async () => (body === undefined ? '' : JSON.stringify(body)) });

function addIssue(id, { parent = null, status = TODO } = {}) {
  world.issues.set(id, {
    id, key: `DEMO-${Number(id) - 10000}`, parent, status, transitions: [{ id: '31', to: DONE, fields: {} }], fields: {},
  });
}
const view = (it) => ({
  id: it.id,
  key: it.key,
  fields: {
    summary: `Summary ${it.key}`,
    status: it.status,
    project: PROJECT,
    subtasks: [...world.issues.values()].filter((c) => c.parent === it.id).map((c) => ({ key: c.key, fields: { status: c.status } })),
    ...it.fields,
  },
});

async function handle(as, path, init = {}) {
  const url = new URL(path, 'https://x');
  const p = url.pathname;
  const method = init.method || 'GET';
  const body = init.body ? JSON.parse(init.body) : null;
  world.calls.push(`${as} ${method} ${p}`);

  if (p === '/rest/api/3/search/jql') {
    world.searches.push({ as, ...body });
    if (/Rank/.test(body.jql) && world.noRank) return response(400, { errorMessages: ['no field Rank'] });
    const parents = body.jql.match(/parent in \(([^)]*)\)/)?.[1].split(', ');
    const hits = [...world.issues.values()].filter((i) =>
      parents ? parents.includes(i.parent) && i.status !== DONE : !i.parent,
    );
    const start = Number(body.nextPageToken || 0);
    const end = start + Math.min(body.maxResults, world.pageSize);
    return response(200, { issues: hits.slice(start, end).map(view), ...(end < hits.length ? { nextPageToken: String(end) } : {}) });
  }
  if (p === '/rest/api/3/permissions/check') {
    // What real Jira answers to a Forge app.
    return response(403, { errorMessages: ['Only Jira administrators and Connect apps can perform this operation.'] });
  }
  if (p === '/rest/api/3/user/viewissue/search' || p === '/rest/api/3/user/permission/search') {
    const accountId = url.searchParams.get('accountId');
    const permission = url.searchParams.get('permissions') || 'BROWSE_PROJECTS';
    const key = url.searchParams.get('issueKey');
    if (as !== 'app') return response(403, { errorMessages: ['must be asked as the app'] });
    if (permission === 'ADMINISTER_PROJECTS' || permission === 'ADMINISTER') {
      if (world.adminLookupFails) return response(500, {});
      if (permission === 'ADMINISTER' && world.globalSearchFails) return response(400, { errorMessages: ['global permission not supported'] });
      const holders = permission === 'ADMINISTER' ? world.jiraAdmins : url.searchParams.get('projectKey') === PROJECT.key ? world.projectAdmins : [];
      return response(200, holders.includes(accountId) ? [{ accountId, active: true }] : []);
    }
    if (world.lookupFails[permission]?.includes(key)) return response(403, { errorMessages: ['Forbidden'] });
    const mine = world.granted[accountId];
    return response(200, mine && !(mine.except?.[permission] || []).includes(key) ? [{ accountId, active: true }] : []);
  }
  if (p === '/rest/api/3/user/assignable/search') {
    const user = (accountId, displayName, accountType = 'atlassian', active = true) => ({ accountId, displayName, accountType, active });
    return response(200, [
      user('b1', 'config-fy26-bot'), user('a1', 'Automation for Jira', 'app'), user('c1', 'Portal Customer', 'customer'),
      user('g1', 'Gone Person', 'atlassian', false), user('bob', 'Bob Abbott'), user('carol', 'Carol'),
    ]);
  }
  if (p === '/rest/api/3/mypermissions') {
    const keys = url.searchParams.get('permissions').split(',');
    const granted = {
      ADMINISTER_PROJECTS: world.admin && url.searchParams.get('projectId') === PROJECT.id,
      ADMINISTER: world.jiraAdmin,
    };
    return response(200, {
      permissions: Object.fromEntries(keys.map((k) => [k, { havePermission: granted[k] ?? true }])),
    });
  }
  if (p === '/rest/api/3/field') {
    if (world.fieldsFail) return response(500, {});
    return response(200, [
      { id: 'summary', schema: { type: 'string' } },
      { id: NOTE, name: 'Mini note', schema: { custom: 'ari:cloud:ecosystem::extension/app/env-dev/static/coown-mini-note' } },
    ]);
  }
  if (p === '/rest/api/3/user') {
    const id = url.searchParams.get('accountId');
    const user = { accountId: id, displayName: id.toUpperCase(), accountType: id === 'coown-app' ? 'app' : 'atlassian', active: true };
    if (url.searchParams.get('expand') === 'groups') user.groups = { items: (world.groups[id] || []).map((name) => ({ name })) };
    return response(200, user);
  }

  const m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)(\/\w+)?$/);
  const issue = m && [...world.issues.values()].find((i) => i.id === m[1] || i.key === m[1]);
  if (!issue) return response(404, { errorMessages: ['Issue does not exist'] });
  if (!m[2]) return response(200, view(issue));
  if (m[2] === '/transitions' && method === 'GET') return response(200, { transitions: issue.transitions });
  if (m[2] === '/transitions') {
    // Jira runs the CoOwn workflow validator during the transition.
    const verdict = await index.validateCompletion({ issue: { id: issue.id, key: issue.key }, user: { accountId: as === 'app' ? 'coown-app' : 'alice' } });
    world.validated.push(issue.key);
    if (!verdict.result) return response(400, { errorMessages: [verdict.errorMessage], errors: {} });
    issue.status = issue.transitions.find((t) => t.id === body.transition.id).to;
    world.closed.push(issue.key);
    return response(204);
  }
  if (m[2] === '/comment') {
    world.comments.push({ key: issue.key, as, doc: body.body });
    return response(201, {});
  }
  throw new Error(`unexpected ${as} ${method} ${path}`);
}

const route = (strings, ...values) => strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(values[i]) : ''), '');
mock.module('@forge/api', {
  defaultExport: {
    asUser: () => ({ requestJira: (path, init) => handle('user', path, init) }),
    asApp: () => ({ requestJira: (path, init) => handle('app', path, init) }),
  },
  namedExports: { route, getAppContext: () => ({ environmentAri: { environmentId: 'env-dev' } }) },
});
mock.module('@forge/events', {
  namedExports: {
    Queue: class {
      constructor({ key }) { this.key = key; }
      async push(event) { queue.push({ queueName: this.key, ...event }); }
    },
  },
});
mock.module('@forge/kvs', {
  namedExports: {
    kvs: {
      get: async (k) => (store.has(k) ? structuredClone(store.get(k)) : undefined),
      batchGet: async (keys) => ({
        successfulKeys: keys.filter(({ key }) => store.has(key)).map(({ key }) => ({ key, value: structuredClone(store.get(key)) })),
      }),
      set: async (k, v) => void store.set(k, structuredClone(v)),
      delete: async (k) => void store.delete(k),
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

const index = await import('../src/index.js');
const { readAudit } = await import('../src/store.js');

const page = (name, payload) => index.workloadHandler[name]({ payload, context: { accountId: 'alice', extension: { project: PROJECT } } });
const closeEvent = (extra = {}) => ({
  issue: { id: '10001', key: 'DEMO-1' },
  atlassianId: 'alice',
  selfGenerated: false,
  changelog: { items: [{ field: 'status', fieldId: 'status', to: '3' }] },
  ...extra,
});
/** Deliver the event, then run whatever was queued, as Forge would. Returns the number of jobs. */
async function deliver(event) {
  await index.onIssueUpdated(event);
  const jobs = queue;
  queue = [];
  for (const job of jobs) await index.runCascade(job);
  return jobs.length;
}
const flat = (node) => (node.text ? node.text : (node.content || []).map(flat).join('\n'));
const soloTeam = (accountId, progress) => ({
  version: 1,
  responsible: accountId,
  members: [{ accountId, role: 'responsible', share: 100, progress, approved: false, note: '' }],
  updatedAt: null,
});

beforeEach(() => {
  store.clear();
  queue = [];
  world = {
    issues: new Map(), calls: [], searches: [], comments: [], closed: [], pageSize: 100,
    admin: true, jiraAdmin: false, noRank: false, fieldsFail: false, granted: { alice: {} }, lookupFails: {},
    projectAdmins: [], jiraAdmins: [], adminLookupFails: false, validated: [], groups: {}, globalSearchFails: false,
  };
  addIssue('10001', { status: DONE });
  addIssue('10002', { parent: '10001' });
  addIssue('10003', { parent: '10001' });
  addIssue('10004', { parent: '10002' });
});

test('closing a parent closes all open descendants, deepest first, with one comment', async () => {
  addIssue('10005', { parent: '10001', status: DONE });
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-2', 'DEMO-3']);
  assert.equal(world.comments.length, 1);
  assert.equal(world.comments[0].key, 'DEMO-1');
  assert.match(flat(world.comments[0].doc), /3 open child items closed too: DEMO-4, DEMO-2, DEMO-3/);
  assert.ok(![...store.keys()].some((k) => k.startsWith('audit:')), 'no CoOwn team on the parent, no audit entry');
});

test('children beyond one search page are found too', async () => {
  world.pageSize = 2;
  for (let id = 10010; id < 10017; id += 1) addIssue(String(id), { parent: '10001' });
  await deliver(closeEvent());
  assert.equal(world.closed.length, 10);
});

test('our own events are ignored', async () => {
  assert.equal(await deliver(closeEvent({ selfGenerated: true })), 0);
  assert.equal(world.calls.length, 0);
});

test('a parent in a non-done status is ignored, and so are other field changes', async () => {
  world.issues.get('10001').status = TODO;
  assert.equal(await deliver(closeEvent()), 0);
  world.issues.get('10001').status = DONE;
  assert.equal(await deliver(closeEvent({ changelog: { items: [{ field: 'summary', fieldId: 'summary' }] } })), 0);
  assert.deepEqual(world.closed, []);
  assert.equal(world.comments.length, 0);
});

test('a parent reopened while the job was queued is left alone', async () => {
  await index.onIssueUpdated(closeEvent());
  assert.equal(queue.length, 1);
  world.issues.get('10001').status = TODO;
  await index.runCascade(queue[0]);
  assert.deepEqual(world.closed, []);
});

test('no comment when there is nothing to close', async () => {
  for (const id of ['10002', '10003', '10004']) world.issues.get(id).status = DONE;
  await deliver(closeEvent());
  assert.equal(world.comments.length, 0);
});

test('children the actor may not transition are skipped and never touched', async () => {
  world.granted.alice.except = { TRANSITION_ISSUES: ['DEMO-3'] };
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-2']);
  assert.ok(!world.calls.some((c) => c.includes('/issue/10003')));
  assert.match(flat(world.comments[0].doc), /DEMO-3: the person who closed the parent may not transition it/);
});

test('an actor without any permission closes nothing, and hidden keys stay hidden', async () => {
  await deliver(closeEvent({ atlassianId: 'mallory' }));
  assert.deepEqual(world.closed, []);
  const text = flat(world.comments[0].doc);
  assert.match(text, /3 more not closed/);
  assert.doesNotMatch(text, /DEMO-[234]/);
});

test('a failed permission lookup leaves that item open and is reported, the rest goes on', async () => {
  world.lookupFails = { TRANSITION_ISSUES: ['DEMO-3'], BROWSE_PROJECTS: ['DEMO-4'] };
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-2']);
  const text = flat(world.comments[0].doc);
  assert.match(text, /DEMO-3: permission check failed/);
  assert.match(text, /1 more not closed: permission check failed/);
  assert.doesNotMatch(text, /DEMO-4/, 'not named while we do not know that the actor may view it');
});

test('when every permission lookup fails nothing is closed, but the comment still appears', async () => {
  world.lookupFails = { TRANSITION_ISSUES: ['DEMO-2', 'DEMO-3', 'DEMO-4'] };
  await deliver(closeEvent());
  assert.deepEqual(world.closed, []);
  assert.match(flat(world.comments[0].doc), /Not closed \(3\)/);
  assert.ok(!world.calls.some((c) => c.includes('/transitions')));
});

test('the CoOwn validator still blocks an unfinished team, and the reason is reported and audited', async () => {
  store.set('team:10002', soloTeam('bob', 40));
  store.set('team:10001', soloTeam('alice', 100));
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-3']);
  assert.equal(world.issues.get('10002').status, TODO);
  assert.match(flat(world.comments[0].doc), /DEMO-2: CoOwn: this work item is 40% done \(still working: BOB\)/);

  const { entries, verification } = await readAudit('10001');
  assert.equal(verification.ok, true);
  assert.equal(entries[0].action, 'cascade_complete');
  assert.equal(entries[0].actor, 'alice');
  assert.deepEqual(entries[0].details.closed, ['DEMO-4', 'DEMO-3']);
  assert.equal(entries[0].details.failed[0].key, 'DEMO-2');
});

test('children without a usable transition are skipped with the reason', async () => {
  world.issues.get('10003').transitions = [{ id: '11', to: TODO }];
  world.issues.get('10004').transitions = [{ id: '31', to: DONE, fields: { resolution: { required: true, name: 'Resolution' } } }];
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-2']);
  const text = flat(world.comments[0].doc);
  assert.match(text, /DEMO-3: no transition to a done status/);
  assert.match(text, /DEMO-4: the transition needs these fields filled in: Resolution/);
});

test('turning the setting off stops the cascade for that project', async () => {
  const saved = await page('setSettings', { cascadeDone: false });
  assert.deepEqual(saved, { ok: true, data: { settings: { cascadeDone: false, adminForceClose: true }, canEdit: true } });
  assert.deepEqual(store.get('settings:500'), { cascadeDone: false, adminForceClose: true });
  assert.equal(await deliver(closeEvent()), 0);
  assert.deepEqual(world.closed, []);
});

test('only project or Jira admins can change the setting; everyone can read it', async () => {
  world.admin = false;
  assert.deepEqual(await page('getSettings'), { ok: true, data: { settings: { cascadeDone: true, adminForceClose: true }, canEdit: false } });
  const res = await page('setSettings', { cascadeDone: false });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'FORBIDDEN');
  assert.equal(store.has('settings:500'), false);
  assert.ok(world.calls.every((c) => c === 'user GET /rest/api/3/mypermissions'), 'checked as the calling user');
});

test('a Jira admin without the project permission can change the setting', async () => {
  Object.assign(world, { admin: false, jiraAdmin: true });
  assert.equal((await page('getSettings')).data.canEdit, true);
  assert.equal((await page('setSettings', { cascadeDone: false })).ok, true);
  assert.deepEqual(store.get('settings:500'), { cascadeDone: false, adminForceClose: true });
});

test('an invalid setting value is refused', async () => {
  const res = await page('setSettings', { cascadeDone: 'yes' });
  assert.equal(res.code, 'BAD_INPUT');
  assert.equal(store.has('settings:500'), false);
});

test('the Tasks tab lists work items with notes and progress, page by page, as the user', async () => {
  world.pageSize = 1;
  world.issues.get('10001').fields = { [NOTE]: 'Needed for the spring audit' };
  world.issues.get('10002').status = DONE;
  addIssue('10009');
  const first = (await page('getTasks')).data;
  assert.deepEqual(first.tasks, [
    {
      key: 'DEMO-1', summary: 'Summary DEMO-1', status: 'Done', statusCategory: 'done',
      subtasks: { done: 1, total: 2 }, miniNote: 'Needed for the spring audit',
    },
  ]);
  const second = (await page('getTasks', { nextPageToken: first.nextPageToken })).data;
  assert.deepEqual(second.tasks.map((t) => [t.key, t.miniNote]), [['DEMO-9', null]]);
  assert.equal(second.nextPageToken, null);
  const s = world.searches[0];
  assert.equal(s.as, 'user');
  assert.equal(s.maxResults, 50);
  assert.equal(s.jql, 'project = "DEMO" AND issuetype not in subTaskIssueTypes() ORDER BY Rank ASC');
  assert.equal(world.calls.filter((c) => c.endsWith('/field')).length, 1, 'field id is cached');
});

test('the Tasks tab still works without a Rank field or without the mini note field', async () => {
  world.noRank = true;
  world.fieldsFail = true;
  const res = await page('getTasks');
  assert.equal(res.ok, true);
  assert.equal(res.data.tasks[0].key, 'DEMO-1');
  assert.equal(res.data.tasks[0].miniNote, null);
});

test('co-owner suggestions leave out bots, apps, customers and inactive people', async () => {
  const fromRovo = await index.suggestAction({ issueKey: 'DEMO-1' });
  assert.deepEqual(fromRovo.suggestions.map((s) => s.name).sort(), ['Bob Abbott', 'Carol']);
  const fromPanel = await index.panelHandler.suggest({ context: { accountId: 'alice', extension: { issue: { id: '10001', key: 'DEMO-1' } } } });
  assert.deepEqual(fromPanel.data.suggestions.map((s) => s.displayName).sort(), ['Bob Abbott', 'Carol']);
});

test('the Rovo getTeam action includes the mini note', async () => {
  world.issues.get('10001').fields = { [NOTE]: 'Needed for the spring audit' };
  assert.equal((await index.getTeamAction({ issueKey: 'DEMO-1' })).miniNote, 'Needed for the spring audit');
  assert.equal((await index.getTeamAction({ issueKey: 'DEMO-2' })).miniNote, undefined);
});

// ---------- Admin force close ----------
const auditActions = async (issueId) => (await readAudit(issueId)).entries.map((e) => e.action);
const bypassKeys = () => [...store.keys()].filter((k) => k.startsWith('bypass:'));

test('a project admin closing the parent closes every child, unfinished co-owners included', async () => {
  world.projectAdmins = ['alice'];
  store.set('team:10002', soloTeam('bob', 40));
  store.set('team:10001', soloTeam('alice', 100));
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-2', 'DEMO-3']);
  const text = flat(world.comments[0].doc);
  assert.match(text, /Closed by project admin ALICE \(admin force close\): 3 child items: DEMO-4, DEMO-2, DEMO-3/);
  assert.match(text, /Including 1 that still had unfinished co-owner work: DEMO-2 \(BOB\)/);
  assert.deepEqual(bypassKeys(), [], 'bypass records are removed after each transition');

  const child = await readAudit('10002');
  assert.equal(child.verification.ok, true);
  assert.equal(child.entries[0].action, 'admin_force_close');
  assert.equal(child.entries[0].actor, 'alice');
  assert.deepEqual(child.entries[0].details.unfinished, ['bob']);
  const parent = await readAudit('10001');
  assert.equal(parent.entries[0].details.force, true);
  assert.deepEqual(parent.entries[0].details.forced, ['DEMO-2']);
});

test('a Jira admin without the project permission force closes too', async () => {
  world.jiraAdmins = ['alice'];
  store.set('team:10003', soloTeam('bob', 0));
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-2', 'DEMO-3']);
  assert.deepEqual(await auditActions('10003'), ['admin_force_close']);
});

test('with admin force close off, an admin gets the normal cascade', async () => {
  world.projectAdmins = ['alice'];
  store.set('settings:500', { cascadeDone: true, adminForceClose: false });
  store.set('team:10002', soloTeam('bob', 40));
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-3']);
  assert.doesNotMatch(flat(world.comments[0].doc), /admin force close/);
  assert.deepEqual(await auditActions('10002'), []);
  assert.deepEqual(bypassKeys(), []);
});

test('a non-admin is unchanged: no bypass is written and the lock holds', async () => {
  store.set('team:10002', soloTeam('bob', 40));
  const sets = [];
  const original = store.set.bind(store);
  store.set = (k, v) => (sets.push(k), original(k, v));
  try {
    await deliver(closeEvent());
  } finally {
    store.set = original;
  }
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-3']);
  assert.ok(!sets.some((k) => k.startsWith('bypass:')));
});

test('force mode still skips items the admin cannot see, but needs no transition permission', async () => {
  world.projectAdmins = ['alice'];
  world.granted.alice.except = { BROWSE_PROJECTS: ['DEMO-3'], TRANSITION_ISSUES: ['DEMO-4'] };
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-2']);
  const text = flat(world.comments[0].doc);
  assert.match(text, /1 more not closed: the person who moved DEMO-1 cannot view them/);
  assert.doesNotMatch(text, /DEMO-3/);
});

test('force mode still skips children without a done transition', async () => {
  world.projectAdmins = ['alice'];
  world.issues.get('10003').transitions = [{ id: '11', to: TODO }];
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-2']);
  assert.match(flat(world.comments[0].doc), /DEMO-3: no transition to a done status/);
});

test('a failed admin lookup falls back to the normal cascade', async () => {
  world.projectAdmins = ['alice'];
  world.adminLookupFails = true;
  store.set('team:10002', soloTeam('bob', 40));
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-3']);
});

test('the validator honours a live bypass and ignores an expired one', async () => {
  store.set('team:10002', soloTeam('bob', 40));
  const args = { issue: { id: '10002', key: 'DEMO-2' }, user: { accountId: 'coown-app' } };
  assert.equal((await index.validateCompletion(args)).result, false);
  store.set('bypass:10002', { actor: 'alice', parent: 'DEMO-1', expires: Date.now() + 60000 });
  assert.equal((await index.validateCompletion(args)).result, true);
  store.set('bypass:10002', { actor: 'alice', parent: 'DEMO-1', expires: Date.now() - 1 });
  assert.equal((await index.validateCompletion(args)).result, false);
});

test('a project admin may close an item whose own co-owners have not finished', async () => {
  store.set('team:10001', soloTeam('bob', 30));
  const args = (accountId) => ({ issue: { id: '10001', key: 'DEMO-1' }, user: { accountId } });

  assert.equal((await index.validateCompletion(args('alice'))).result, false, 'not an admin yet');
  world.projectAdmins = ['alice'];
  assert.equal((await index.validateCompletion(args('alice'))).result, true);
  const { entries } = await readAudit('10001');
  assert.equal(entries.at(-1).action, 'admin_force_close');
  assert.deepEqual(entries.at(-1).details.unfinished, ['bob']);

  store.set('settings:500', { cascadeDone: true, adminForceClose: false });
  assert.equal((await index.validateCompletion(args('alice'))).result, false, 'setting off');
});

test('a failed admin lookup in the validator keeps the lock closed', async () => {
  store.set('team:10001', soloTeam('bob', 30));
  world.projectAdmins = ['alice'];
  world.adminLookupFails = true;
  const verdict = await index.validateCompletion({ issue: { id: '10001', key: 'DEMO-1' }, user: { accountId: 'alice' } });
  assert.equal(verdict.result, false);
});

test('the admin force close setting can be changed on its own', async () => {
  const saved = await page('setSettings', { adminForceClose: false });
  assert.deepEqual(saved.data.settings, { cascadeDone: true, adminForceClose: false });
  assert.equal((await page('setSettings', { adminForceClose: 'no' })).code, 'BAD_INPUT');
});

// ---------- Regression (2.5.1): the app's own admin rights must not open the lock ----------
test('a non-admin cascade keeps the lock even though the app account itself is an admin', async () => {
  world.projectAdmins = ['coown-app'];
  world.jiraAdmins = ['coown-app'];
  world.groups['coown-app'] = ['atlassian-addons-admin', 'site-admins'];
  store.set('team:10002', soloTeam('bob', 40));
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-3']);
  assert.equal(world.issues.get('10002').status, TODO);
  assert.deepEqual(await auditActions('10002'), [], 'no forced close recorded for the app');
  assert.doesNotMatch(flat(world.comments[0].doc), /admin force close/);
});

test('a Jira admin found only through the admin group force closes, with the force wording', async () => {
  world.globalSearchFails = true;
  world.groups.alice = ['site-admins'];
  store.set('team:10002', soloTeam('bob', 0));
  await deliver(closeEvent());
  assert.deepEqual(world.closed, ['DEMO-4', 'DEMO-2', 'DEMO-3']);
  const text = flat(world.comments[0].doc);
  assert.match(text, /Closed by project admin ALICE \(admin force close\)/);
  assert.match(text, /DEMO-2 \(BOB\)/);
  const child = await readAudit('10002');
  assert.equal(child.entries[0].action, 'admin_force_close');
  assert.equal(child.entries[0].actor, 'alice');
});

test('the validator never treats the app account as an admin closing an item', async () => {
  world.projectAdmins = ['coown-app'];
  world.groups['coown-app'] = ['site-admins'];
  store.set('team:10001', soloTeam('bob', 30));
  const verdict = await index.validateCompletion({ issue: { id: '10001', key: 'DEMO-1' }, user: { accountId: 'coown-app' } });
  assert.equal(verdict.result, false);
});
