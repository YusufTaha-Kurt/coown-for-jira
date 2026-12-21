// Mini note on project screens: pure planning plus the handlers in src/index.js,
// against a fake Jira that holds projects, screen schemes and screens.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/core/screens.js';

const NOTE = 'customfield_77';
const FIELDS = [{ id: NOTE, schema: { custom: 'ari:cloud:ecosystem::extension/app/env-dev/static/coown-mini-note' } }];

let world;
let queue = [];
const store = new Map();
const response = (status, body) => ({ status, ok: status < 400, text: async () => (body === undefined ? '' : JSON.stringify(body)) });

function freshWorld() {
  return {
    calls: [],
    fieldExists: true,
    jiraAdmin: { user: true, app: true }, // who holds "Administer Jira"
    projectAdmin: true,
    failPostOn: null,
    projects: {
      100: { id: '100', key: 'CM', style: 'classic', itss: 'itss-1' },
      101: { id: '101', key: 'CM2', style: 'classic', itss: 'itss-1' }, // shares screens with CM
      200: { id: '200', key: 'TM', style: 'next-gen', simplified: true },
    },
    itss: { 'itss-1': ['ss-1', 'ss-2'] },
    screenSchemes: { 'ss-1': { default: 1, create: 2 }, 'ss-2': { default: 1, edit: 3, view: 3 } },
    screens: {
      1: [{ id: 11, fields: ['summary', 'description', 'assignee'] }, { id: 12, fields: ['labels'] }],
      2: [{ id: 21, fields: ['summary'] }],
      3: [{ id: 31, fields: ['summary', NOTE] }],
    },
  };
}

async function handle(as, path, init = {}) {
  const url = new URL(path, 'https://x');
  const p = url.pathname;
  const method = init.method || 'GET';
  world.calls.push(`${as} ${method} ${p}`);
  const adminOnly = () => (world.jiraAdmin[as] ? null : response(403, { errorMessages: ['You must have Administer Jira permission.'] }));

  if (p === '/rest/api/3/field') return response(200, world.fieldExists ? FIELDS : []);
  if (p === '/rest/api/3/mypermissions') {
    const keys = url.searchParams.get('permissions').split(',');
    const has = { ADMINISTER_PROJECTS: world.projectAdmin, ADMINISTER: world.jiraAdmin.user };
    return response(200, { permissions: Object.fromEntries(keys.map((k) => [k, { havePermission: !!has[k] }])) });
  }
  if (p === '/rest/api/3/project/search') {
    const all = Object.values(world.projects);
    const start = Number(url.searchParams.get('startAt'));
    return response(200, { values: all.slice(start, start + 2), isLast: start + 2 >= all.length });
  }
  let m = p.match(/^\/rest\/api\/3\/project\/(\w+)$/);
  if (m) {
    const project = world.projects[m[1]] || Object.values(world.projects).find((x) => x.key === m[1]);
    return project ? response(200, project) : response(404, { errorMessages: ['No project'] });
  }
  if (p === '/rest/api/3/issuetypescreenscheme/project') {
    const denied = adminOnly();
    if (denied) return denied;
    const project = world.projects[url.searchParams.get('projectId')];
    return response(200, { values: project?.itss ? [{ issueTypeScreenScheme: { id: project.itss }, projectIds: [project.id] }] : [], isLast: true });
  }
  if (p === '/rest/api/3/issuetypescreenscheme/mapping') {
    const ids = world.itss[url.searchParams.get('issueTypeScreenSchemeId')] || [];
    const start = Number(url.searchParams.get('startAt'));
    return response(200, { values: ids.slice(start, start + 1).map((screenSchemeId) => ({ issueTypeId: 'default', screenSchemeId })), isLast: start + 1 >= ids.length });
  }
  if (p === '/rest/api/3/screenscheme') {
    const id = url.searchParams.get('id');
    return response(200, { values: [{ id, screens: world.screenSchemes[id] }], isLast: true });
  }
  m = p.match(/^\/rest\/api\/3\/screens\/(\d+)\/tabs(?:\/(\d+)\/fields(?:\/([\w-]+)\/move)?)?$/);
  if (m) {
    const [, screenId, tabId, moved] = m;
    const tabs = world.screens[screenId];
    if (!tabId) return response(200, tabs.map((t) => ({ id: t.id, name: `Tab ${t.id}` })));
    const tab = tabs.find((t) => String(t.id) === tabId);
    if (method === 'GET') return response(200, tab.fields.map((id) => ({ id, name: id })));
    const denied = adminOnly();
    if (denied) return denied;
    if (moved) {
      const { after } = JSON.parse(init.body);
      tab.fields = tab.fields.filter((f) => f !== moved);
      tab.fields.splice(tab.fields.indexOf(after) + 1, 0, moved);
      return response(204);
    }
    if (world.failPostOn === screenId) return response(400, { errorMessages: ['Screen is locked.'] });
    tab.fields.push(JSON.parse(init.body).fieldId);
    return response(200, { id: NOTE, name: 'Mini note' });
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
      set: async (k, v) => void store.set(k, structuredClone(v)),
    },
    WhereConditions: {},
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
const click = (projectId = '100') => index.workloadHandler.placeMiniNote({ context: { accountId: 'alice', extension: { project: { id: projectId } } } });
/** Run every queued job as Forge would; delayed retries run too. */
async function drain() {
  const done = [];
  while (queue.length) {
    const job = queue.shift();
    done.push(job);
    await index.runPlaceMiniNote(job);
  }
  return done;
}

beforeEach(() => {
  store.clear();
  queue = [];
  world = freshWorld();
});

test('screen ids are collected once across screen schemes', () => {
  assert.deepEqual(S.screenIdsOf([{ screens: { default: 1, create: 2 } }, { screens: { default: 1, edit: 3, view: null } }]), ['1', '2', '3']);
  assert.deepEqual(S.screenIdsOf(undefined), []);
});

test('a screen gets the field on its first tab, after Description when there is one', () => {
  assert.deepEqual(S.planScreen([{ id: 7, fields: [{ id: 'summary' }, { id: 'description' }] }, { id: 8, fields: [] }], NOTE), { action: 'add', tabId: '7', after: 'description' });
  assert.deepEqual(S.planScreen([{ id: 7, fields: [{ id: 'summary' }] }], NOTE), { action: 'add', tabId: '7', after: null });
  assert.deepEqual(S.planScreen([{ id: 7, fields: [] }, { id: 8, fields: [{ id: NOTE }] }], NOTE), { action: 'already' }, 'any tab counts');
  assert.equal(S.planScreen([], NOTE).action, 'skip');
});

test('company-managed and team-managed projects are told apart', () => {
  assert.equal(S.isCompanyManaged({ style: 'classic' }), true);
  assert.equal(S.isCompanyManaged({ simplified: false }), true);
  assert.equal(S.isCompanyManaged({ style: 'next-gen', simplified: true }), false);
  assert.equal(S.isCompanyManaged(undefined), false);
});

test('result messages say what happened', () => {
  const r = { status: 'done', ...S.emptyResult() };
  S.addOutcome(r, '1', { action: 'added' });
  S.addOutcome(r, '2', { action: 'already' });
  S.addOutcome(r, '3', { action: 'error', error: 'Screen is locked.' });
  assert.equal(S.describeResult(r), 'Mini note: added to 1 screen, already on 1 screen, 1 failed: Screen is locked..');
  assert.match(S.describeResult({ status: 'team-managed' }), /team-managed project/);
  assert.match(S.describeResult({ status: 'no-field' }), /does not exist yet/);
});

test('the Settings button puts Mini note after Description on every screen, and a second click changes nothing', async () => {
  const first = await click();
  assert.equal(first.ok, true);
  assert.deepEqual({ ...first.data, message: undefined }, { status: 'done', added: 2, already: 1, skipped: [], errors: [], message: undefined });
  assert.equal(first.data.message, 'Mini note: added to 2 screens, already on 1 screen.');
  assert.deepEqual(world.screens[1][0].fields, ['summary', 'description', NOTE, 'assignee']);
  assert.deepEqual(world.screens[2][0].fields, ['summary', NOTE]);
  assert.ok(world.calls.filter((c) => c.includes('/screens/')).every((c) => c.startsWith('user ')), 'runs as the admin who clicked');

  const again = await click();
  assert.equal(again.data.added, 0);
  assert.equal(again.data.already, 3);
});

test('people who are neither project nor Jira admins cannot use the button', async () => {
  world.projectAdmin = false;
  world.jiraAdmin.user = false;
  const res = await click();
  assert.equal(res.code, 'FORBIDDEN');
  assert.ok(!world.calls.some((c) => c.includes('/screens/') || c.includes('screenscheme')));
});

test('a project admin without Administer Jira gets Jira\'s refusal as a message, nothing changes', async () => {
  world.jiraAdmin.user = false;
  const res = await click();
  assert.equal(res.ok, true);
  assert.equal(res.data.added, 0);
  assert.match(res.data.message, /failed: You must have Administer Jira permission/);
  assert.deepEqual(world.screens[2][0].fields, ['summary']);
});

test('a team-managed project gets a clear status instead of an error', async () => {
  const res = await click('200');
  assert.equal(res.data.status, 'team-managed');
  assert.match(res.data.message, /Work types/);
});

test('one locked screen does not stop the others', async () => {
  world.failPostOn = '1';
  const res = (await click()).data;
  assert.equal(res.added, 1);
  assert.deepEqual(res.errors, [{ screenId: '1', error: 'Screen is locked.' }]);
});

test('install and upgrade cover every company-managed project, as the app, visiting shared screens once', async () => {
  await index.onAppInstalled({ id: 'install-1' });
  const jobs = await drain();
  assert.equal(jobs.length, 1);
  assert.deepEqual(world.screens[2][0].fields, ['summary', NOTE]);
  assert.equal(world.calls.filter((c) => c === 'app POST /rest/api/3/screens/1/tabs/11/fields').length, 1);
  assert.ok(!world.calls.some((c) => c.includes('/project/200') && c.includes('screen')), 'team-managed projects are left alone');
  assert.ok(world.calls.filter((c) => c.includes('/screens/')).every((c) => c.startsWith('app ')));
});

test('if the field does not exist yet after install, the job retries a few times and then stops', async () => {
  world.fieldExists = false;
  await index.onAppInstalled({});
  const jobs = await drain();
  assert.deepEqual(jobs.map((j) => [j.body.attempt, j.delayInSeconds ?? 0]), [[1, 0], [2, 60], [3, 60]]);
});

test('a new company-managed project gets the field; a team-managed one is skipped', async () => {
  await index.onProjectCreated({ project: { id: 101, key: 'CM2' } });
  await index.onProjectCreated({ project: { id: 200, key: 'TM' } });
  await index.onProjectCreated({});
  const jobs = await drain();
  assert.equal(jobs.length, 2);
  assert.deepEqual(world.screens[2][0].fields, ['summary', NOTE]);
});

test('without Administer Jira for the app, install reports errors and changes nothing', async () => {
  world.jiraAdmin.app = false;
  await index.onAppInstalled({});
  await drain();
  assert.deepEqual(world.screens[2][0].fields, ['summary']);
});
