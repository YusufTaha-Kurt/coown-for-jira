// Resolver- and handler-level tests for cascade complete, project settings and mini notes.
// Everything goes through src/index.js with a fake Jira and fake Forge storage.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const TODO = { name: 'To Do', statusCategory: { key: 'new' } };
const DONE = { name: 'Done', statusCategory: { key: 'done' } };
const PROJECT = { id: '500', key: 'DEMO' };
const NOTE = 'customfield_77';
const STATUSES = { 1: { id: '1', ...{ name: 'To Do', statusCategory: { key: 'new' } } }, 2: { id: '2', name: 'In Progress', statusCategory: { key: 'indeterminate' } }, 3: { id: '3', name: 'Done', statusCategory: { key: 'done' } } };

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
      parents ? parents.includes(i.parent) && (!/statusCategory != Done/.test(body.jql) || i.status !== DONE) : !i.parent,
    );
    const start = Number(body.nextPageToken || 0);
    const end = start + Math.min(body.maxResults, world.pageSize);
    return response(200, { issues: hits.slice(start, end).map(view), ...(end < hits.length ? { nextPageToken: String(end) } : {}) });
  }
  const st = p.match(/^\/rest\/api\/3\/status\/(\w+)$/);
  if (st) return STATUSES[st[1]] ? response(200, STATUSES[st[1]]) : response(404, {});
  if (p === '/rest/api/3/issue/bulkfetch') {
    const hits = body.issueIdsOrKeys.map((id) => world.issues.get(String(id))).filter((i) => i && !world.hidden.includes(i.id));
    return response(200, { issues: hits.map(view), issueErrors: [] });
  }
  if (p === '/rest/api/3/project/DEMO') return response(200, PROJECT);
  if (p === '/rest/api/3/search/approximate-count') {
    world.counts.push(body.jql);
    const all = [...world.issues.values()].filter((i) => !/not in subTaskIssueTypes/.test(body.jql) || !world.subtaskIds.includes(i.id));
    return response(200, { count: all.filter((i) => !/statusCategory = Done/.test(body.jql) || i.status === DONE).length });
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
      user('bb0', 'OneAtlassian Bitbucket0'),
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
    const user = { accountId: id, displayName: id.toUpperCase(), accountType: world.accountTypes[id] || (id === 'coown-app' ? 'app' : 'atlassian'), active: true };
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
    projectAdmins: [], jiraAdmins: [], adminLookupFails: false, validated: [], groups: {}, globalSearchFails: false, counts: [], subtaskIds: [], hidden: [], accountTypes: {},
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
  assert.ok(!store.has('audithead:10001'), 'no CoOwn team on the parent, no audit entry');
  assert.deepEqual(await auditActions('10002'), ['completed'], 'every closed child is in the completion log');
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
  const history = world.searches.find((s) => /assignee is not EMPTY/.test(s.jql));
  assert.match(history.jql, /\(resolved >= -90d OR \(statusCategory = Done AND updated >= -90d\)\)/);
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
  assert.deepEqual(await auditActions('10003'), ['admin_force_close', 'completed']);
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

// ---------- Bulk status change (2.6.0) ----------
const PROGRESS = { name: 'In Progress', statusCategory: { key: 'indeterminate' } };
const REVIEW = { name: 'In Review', statusCategory: { key: 'indeterminate' } };
const withProgress = (id) => {
  const it = world.issues.get(id);
  it.transitions = [
    { id: '41', name: 'Review', to: REVIEW, fields: {} },
    { id: '21', name: 'Start', to: PROGRESS, fields: {} },
    ...it.transitions,
  ];
};

test('bulk Done moves each selected item as the user and reports each one', async () => {
  world.issues.get('10001').status = TODO;
  store.set('team:10003', soloTeam('bob', 100));
  const res = await page('bulkStatus', { keys: ['DEMO-3', 'demo-1', 'DEMO-3'], target: 'done' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.results.map((r) => [r.key, r.outcome, r.status]), [
    ['DEMO-3', 'changed', 'Done'],
    ['DEMO-1', 'changed', 'Done'],
  ]);
  assert.ok(world.calls.includes('user POST /rest/api/3/issue/10003/transitions'), 'transitions run as the user');
  const audit = await readAudit('10003');
  assert.equal(audit.entries[0].action, 'completed');
  assert.equal(audit.entries[0].actor, 'alice');
  assert.deepEqual(audit.entries[0].details, { from: 'To Do', to: 'Done', method: 'bulk' });
  assert.deepEqual(await auditActions('10001'), ['completed'], 'logged without a CoOwn team too');
});

test('bulk Done shows the CoOwn lock message for unfinished items and carries on', async () => {
  store.set('team:10002', soloTeam('bob', 40));
  const res = await page('bulkStatus', { keys: ['DEMO-2', 'DEMO-3'], target: 'done' });
  const [locked, closed] = res.data.results;
  assert.equal(locked.outcome, 'failed');
  assert.match(locked.reason, /CoOwn/);
  assert.match(locked.reason, /BOB/);
  assert.equal(closed.outcome, 'changed');
  assert.equal(world.issues.get('10002').status, TODO);
});

test('bulk In progress picks the transition named like the target', async () => {
  withProgress('10002');
  const res = await page('bulkStatus', { keys: ['DEMO-2'], target: 'progress' });
  assert.equal(res.data.results[0].status, 'In Progress');
  assert.equal(world.issues.get('10002').status, PROGRESS);
});

test('bulk change reports items without a matching transition, and items already there', async () => {
  const res = await page('bulkStatus', { keys: ['DEMO-2', 'DEMO-1'], target: 'progress' });
  assert.deepEqual(res.data.results.map((r) => r.outcome), ['skipped', 'skipped']);
  assert.equal(res.data.results[0].reason, 'no transition');
  const done = await page('bulkStatus', { keys: ['DEMO-1'], target: 'done' });
  assert.equal(done.data.results[0].outcome, 'unchanged');
});

test('bulk change refuses more than 50 items and unknown targets', async () => {
  const keys = Array.from({ length: 51 }, (_, i) => `DEMO-${i + 1}`);
  const many = await page('bulkStatus', { keys, target: 'done' });
  assert.equal(many.ok, false);
  assert.match(many.message, /at most 50/);
  const odd = await page('bulkStatus', { keys: ['DEMO-2'], target: 'archive' });
  assert.equal(odd.ok, false);
  for (const payload of [{ keys: ['DEMO-2'] }, { keys: ['DEMO-2'], target: '' }, { keys: ['DEMO-2'], target: null }]) {
    const none = await page('bulkStatus', payload);
    assert.equal(none.ok, false, 'no target, no default');
    assert.match(none.message, /Choose In progress or Done/);
  }
  assert.equal(world.issues.get('10002').status, TODO);
  assert.ok(!world.calls.some((c) => c.includes('/transitions')));
});

test('bulk change skips items of another project and ones the user cannot view', async () => {
  world.issues.get('10002').fields.project = { id: '600', key: 'OTHER' };
  const res = await page('bulkStatus', { keys: ['DEMO-2', 'DEMO-99'], target: 'done' });
  assert.deepEqual(res.data.results.map((r) => r.reason), ['not in this project', 'you cannot view it']);
});

// ---------- Completion percentage (2.6.0) ----------
test('completion of a work item counts done descendants and its CoOwn progress', async () => {
  world.issues.get('10001').status = TODO;
  world.issues.get('10003').status = DONE;
  store.set('team:10001', soloTeam('bob', 30));
  const res = await index.getCompletionAction({ issueKey: 'DEMO-1' });
  assert.equal(res.overallPercent, 33);
  assert.deepEqual(res.childItems, { total: 3, done: 1, percent: 33 });
  assert.equal(res.coownProgressPercent, 30);
  assert.ok(world.searches.every((s) => s.as === 'user'), 'searches run as the user');
});

test('completion of a leaf item uses CoOwn progress, else its status', async () => {
  store.set('team:10003', soloTeam('bob', 60));
  assert.equal((await index.getCompletionAction({ issueKey: 'DEMO-3' })).overallPercent, 60);
  const leaf = await index.getCompletionAction({ issueKey: 'DEMO-4' });
  assert.equal(leaf.overallPercent, 0);
  assert.equal(leaf.basis, 'status of the item');
});

test('completion of a project counts top-level and all work items', async () => {
  world.subtaskIds = ['10004'];
  const res = await index.getCompletionAction({ projectKey: 'demo' });
  assert.equal(res.projectKey, 'DEMO');
  assert.deepEqual(res.topLevelItems, { total: 3, done: 1, percent: 33 });
  assert.deepEqual(res.allWorkItems, { total: 4, done: 1, percent: 25 });
  assert.equal(res.overallPercent, 33);
});

test('completion without a key asks which item or project', async () => {
  assert.match(await index.getCompletionAction({}), /which work item/);
  assert.match(await index.getCompletionAction({ issueKey: 'DEMO-99' }), /cannot view it/);
});

// ---------- Completion log (2.7.0) ----------
const statusEvent = (id, from, to, extra = {}) => ({
  issue: { id, key: `DEMO-${Number(id) - 10000}`, fields: { summary: `Summary ${id}`, project: PROJECT } },
  atlassianId: 'alice',
  selfGenerated: false,
  changelog: { items: [{ field: 'status', fieldId: 'status', from, fromString: STATUSES[from]?.name, to, toString: STATUSES[to].name }] },
  ...extra,
});
const projectLog = () => store.get('donelog:500') || [];

test('a manual move into done and back out is logged, with who, from and to', async () => {
  await index.onIssueUpdated(statusEvent('10003', '2', '3'));
  await index.onIssueUpdated(statusEvent('10003', '3', '1'));
  const audit = await readAudit('10003');
  assert.deepEqual(audit.entries.map((e) => [e.action, e.actor, e.details.from, e.details.to, e.details.method]), [
    ['reopened', 'alice', 'Done', 'To Do', 'manual'],
    ['completed', 'alice', 'In Progress', 'Done', 'manual'],
  ]);
  assert.equal(audit.verification.ok, true, 'the entries are part of the hash chain');
  assert.deepEqual(projectLog().map((e) => [e.key, e.kind]), [['DEMO-3', 'reopened'], ['DEMO-3', 'completed']]);
});

test('status moves that do not cross the done line, other fields and our own events are not logged', async () => {
  await index.onIssueUpdated(statusEvent('10003', '1', '2'));
  await index.onIssueUpdated(statusEvent('10003', '2', '3', { selfGenerated: true }));
  await index.onIssueUpdated({ ...statusEvent('10003', '2', '3'), changelog: { items: [{ field: 'summary', fieldId: 'summary' }] } });
  assert.deepEqual(projectLog(), []);
});

test('a move by an app or automation account is logged as automation', async () => {
  world.accountTypes.robot = 'app';
  await index.onIssueUpdated(statusEvent('10003', '1', '3', { atlassianId: 'robot' }));
  assert.equal(projectLog()[0].method, 'automation');
  assert.equal(projectLog()[0].actor, 'robot');
});

test('a bulk move is logged once even when Jira also sends the event', async () => {
  await page('bulkStatus', { keys: ['DEMO-3'], target: 'done' });
  await index.onIssueUpdated(statusEvent('10003', '1', '3'));
  assert.deepEqual(projectLog().map((e) => e.method), ['bulk']);
  assert.ok(!store.has('donemark:10003'), 'the mark is used up');
});

test('the cascade logs each child with the person who closed the parent', async () => {
  store.set('team:10002', soloTeam('bob', 100));
  await deliver(closeEvent());
  assert.deepEqual(projectLog().map((e) => [e.key, e.actor, e.method]).reverse(), [
    ['DEMO-4', 'alice', 'cascade'], ['DEMO-2', 'alice', 'cascade'], ['DEMO-3', 'alice', 'cascade'],
  ]);
});

test('an admin closing an unfinished item directly is logged as admin force close', async () => {
  world.projectAdmins = ['alice'];
  store.set('team:10003', soloTeam('bob', 10));
  const verdict = await index.validateCompletion({ issue: { id: '10003', key: 'DEMO-3' }, user: { accountId: 'alice' } });
  assert.equal(verdict.result, true);
  await index.onIssueUpdated(statusEvent('10003', '1', '3'));
  assert.equal(projectLog()[0].method, 'admin_force');
  assert.equal(projectLog()[0].actor, 'alice');
});

test('the Log tab shows only items the viewer can see, newest first, with a filter', async () => {
  await index.onIssueUpdated(statusEvent('10002', '1', '3'));
  await index.onIssueUpdated(statusEvent('10003', '1', '3'));
  await index.onIssueUpdated(statusEvent('10003', '3', '1'));
  world.hidden = ['10002'];
  const all = await page('getDoneLog', { kind: 'all' });
  assert.deepEqual(all.data.entries.map((e) => [e.key, e.kind, e.actorName]), [['DEMO-3', 'reopened', 'ALICE'], ['DEMO-3', 'completed', 'ALICE']]);
  const reopened = await page('getDoneLog', { kind: 'reopened' });
  assert.equal(reopened.data.entries.length, 1);
  assert.ok(!Object.keys(index.workloadHandler).some((n) => /delete|clear|edit/i.test(n) && /log/i.test(n)), 'no way to change the log');
});

test('Rovo can tell who closed an item and what was closed in a project', async () => {
  await index.onIssueUpdated(statusEvent('10003', '1', '3'));
  const item = await index.getDoneLogAction({ issueKey: 'DEMO-3' });
  assert.equal(item.entries[0].by, 'ALICE');
  assert.equal(item.entries[0].kind, 'completed');
  assert.equal(item.intact, true);
  const project = await index.getDoneLogAction({ projectKey: 'DEMO' });
  assert.equal(project.entries[0].issueKey, 'DEMO-3');
});
