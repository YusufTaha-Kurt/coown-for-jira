// Thin wrappers around the Jira Cloud REST API.
// Rule of thumb: anything done on behalf of a person uses asUser() so Jira enforces
// their permissions; asApp() is only used for app-owned data (issue property mirror,
// notifications) and for permission lookups about *other* people.
import api, { route, getAppContext } from '@forge/api';
import { jiraErrorText } from './core/cascade.js';
import { isActivePerson } from './core/insights.js';

export class JiraError extends Error {
  constructor(status, message, detail = '') {
    super(message);
    this.status = status;
    this.detail = detail; // Jira's own explanation, e.g. a workflow validator message
  }
}

async function json(res, what) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    throw new JiraError(res.status, `${what} failed (${res.status}): ${text.slice(0, 300)}`, jiraErrorText(text, `Jira error ${res.status}`));
  }
  return text ? JSON.parse(text) : null;
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

export async function getIssue(issueIdOrKey, fields = 'summary,assignee,labels,components,project,status') {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueIdOrKey}?fields=${fields}`, { headers: JSON_HEADERS });
  return json(res, 'Reading the work item');
}

/** Permissions of the calling user on one issue. */
export async function myPermissions(issueId) {
  const res = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=${'BROWSE_PROJECTS,EDIT_ISSUES,ASSIGN_ISSUES'}`,
      { headers: JSON_HEADERS },
    );
  const body = await json(res, 'Checking your permissions');
  const has = (k) => !!body?.permissions?.[k]?.havePermission;
  return { canView: has('BROWSE_PROJECTS'), canEdit: has('EDIT_ISSUES'), canAssign: has('ASSIGN_ISSUES') };
}

/** True when accountId may see the issue (project permission + issue security level). */
export async function userCanViewIssue(issueKey, accountId) {
  const res = await api
    .asApp()
    .requestJira(route`/rest/api/3/user/viewissue/search?issueKey=${issueKey}&accountId=${accountId}&maxResults=${1}`, {
      headers: JSON_HEADERS,
    });
  const users = await json(res, 'Checking who can view the work item');
  return Array.isArray(users) && users.some((u) => u.accountId === accountId && u.active !== false);
}

/** People who can be assigned the issue (used as the candidate pool for suggestions). */
export async function assignableUsers(issueKey, max = 50) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/user/assignable/search?issueKey=${issueKey}&maxResults=${max}`, {
      headers: JSON_HEADERS,
    });
  const users = (await json(res, 'Listing assignable people')) || [];
  return users.filter(isActivePerson);
}

export async function findUsers(query, max = 5) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/user/search?query=${query}&maxResults=${max}`, { headers: JSON_HEADERS });
  const users = (await json(res, 'Searching people')) || [];
  return users.filter(isActivePerson);
}

export async function getUser(accountId) {
  const res = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${accountId}`, { headers: JSON_HEADERS });
  return json(res, 'Reading a user');
}

export async function displayNames(accountIds) {
  const unique = [...new Set(accountIds.filter(Boolean))];
  const pairs = await Promise.all(
    unique.map(async (id) => {
      try {
        const u = await getUser(id);
        return [id, u?.displayName || id];
      } catch {
        return [id, id];
      }
    }),
  );
  return Object.fromEntries(pairs);
}

/** Sets the native Assignee as the calling user, so Jira's Assign permission applies. */
export async function setAssignee(issueId, accountId) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}/assignee`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ accountId: accountId || null }),
  });
  return json(res, 'Updating the assignee');
}

export async function setIssueProperty(issueId, key, value) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}/properties/${key}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify(value),
  });
  return json(res, 'Saving the search index');
}

export async function notifyUsers(issueId, accountIds, subject, textBody) {
  if (!accountIds.length) return null;
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}/notify`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      subject,
      textBody,
      htmlBody: `<p>${textBody.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c])}</p>`,
      to: { users: accountIds.map((accountId) => ({ accountId })) },
    }),
  });
  return json(res, 'Sending the notification');
}

/** JQL search as the calling user (results respect their permissions). */
export async function searchIssues(jql, fields = ['summary'], maxResults = 100, properties = []) {
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ jql, fields, maxResults, properties }),
  });
  const body = await json(res, 'Searching work items');
  return body?.issues || [];
}

/** One page of a JQL search as the calling user: { issues, nextPageToken }. */
export async function searchPage(jql, fields, maxResults, nextPageToken) {
  return pageOf(api.asUser(), jql, fields, maxResults, nextPageToken);
}

async function pageOf(client, jql, fields, maxResults, nextPageToken) {
  const res = await client.requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ jql, fields, maxResults, ...(nextPageToken ? { nextPageToken } : {}) }),
  });
  const body = await json(res, 'Searching work items');
  return { issues: body?.issues || [], nextPageToken: body?.nextPageToken || null };
}

/** True when the calling user administers the project or the whole Jira site. */
export async function canAdministerProject(projectId) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=${'ADMINISTER_PROJECTS,ADMINISTER'}`, {
      headers: JSON_HEADERS,
    });
  const body = await json(res, 'Checking your permissions');
  // A Jira admin does not always hold the project permission, so ask for both.
  return ['ADMINISTER_PROJECTS', 'ADMINISTER'].some((k) => body?.permissions?.[k]?.havePermission === true);
}

/** All fields of the site. */
export async function listFields() {
  const res = await api.asApp().requestJira(route`/rest/api/3/field`, { headers: JSON_HEADERS });
  return (await json(res, 'Listing the fields')) || [];
}

/** Id of the app environment (development, production...) we run in. */
export function environmentId() {
  return getAppContext()?.environmentAri?.environmentId || null;
}

// ---------- Cascade complete ----------
// These run from a Jira event, where no user session exists, so they use asApp().
// The caller must check the acting person's permissions first (userCanViewIssue, userCanTransition).

export async function getIssueAsApp(issueId, fields) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}?fields=${fields}`, { headers: JSON_HEADERS });
  return json(res, 'Reading the work item');
}

/** Open children of any of the given parents, at most `limit`. */
export async function openChildren(parentIds, limit) {
  const out = [];
  for (let i = 0; i < parentIds.length && out.length < limit; i += 50) {
    const ids = parentIds.slice(i, i + 50).map(Number).join(', ');
    let token = null;
    do {
      const page = await pageOf(
        api.asApp(),
        `parent in (${ids}) AND statusCategory != Done ORDER BY key ASC`,
        ['summary', 'status'],
        Math.min(100, limit - out.length),
        token,
      );
      out.push(...page.issues.map((it) => ({ id: it.id, key: it.key, summary: it.fields?.summary || '', status: it.fields?.status || null })));
      token = page.nextPageToken;
    } while (token && out.length < limit);
  }
  return out;
}

/**
 * True when accountId may transition the issue.
 * (POST /permissions/check would do this in bulk, but Jira refuses it to Forge apps.)
 */
export async function userCanTransition(issueKey, accountId) {
  const res = await api
    .asApp()
    .requestJira(
      route`/rest/api/3/user/permission/search?accountId=${accountId}&permissions=${'TRANSITION_ISSUES'}&issueKey=${issueKey}&maxResults=${50}`,
      { headers: JSON_HEADERS },
    );
  const users = await json(res, 'Checking who can transition the work item');
  return Array.isArray(users) && users.some((u) => u.accountId === accountId && u.active !== false);
}

/** Default Atlassian Cloud groups that hold "Administer Jira". */
const ADMIN_GROUP = /^(site-admins|administrators|jira-administrators|org-admins)$|^jira-admins(-|$)/i;

/**
 * Whether a person is a project admin (Administer Projects on the project) or a Jira admin.
 * Asked as the app, for a trigger or validator that runs without that person's session.
 *
 * Only real people count. The app's own account usually holds admin rights, and the cascade
 * transitions children as the app, so an app account must never pass this check.
 * Throws when Jira answered none of the questions.
 */
export async function userIsProjectAdmin(projectKey, accountId) {
  const userRes = await api
    .asApp()
    .requestJira(route`/rest/api/3/user?accountId=${accountId}&expand=${'groups'}`, { headers: JSON_HEADERS });
  const user = await json(userRes, 'Reading a user');
  if (!isActivePerson(user)) return false;

  const holds = async (query) => {
    const res = await api.asApp().requestJira(query, { headers: JSON_HEADERS });
    const users = await json(res, 'Checking who administers the project');
    return Array.isArray(users) && users.some((u) => u.accountId === accountId && u.active !== false);
  };
  const checks = [
    () => holds(route`/rest/api/3/user/permission/search?accountId=${accountId}&permissions=${'ADMINISTER_PROJECTS'}&projectKey=${projectKey}&maxResults=${50}`),
    () => holds(route`/rest/api/3/user/permission/search?accountId=${accountId}&permissions=${'ADMINISTER'}&projectKey=${projectKey}&maxResults=${50}`),
  ];
  let answered = 0;
  for (const check of checks) {
    try {
      if (await check()) return true;
      answered += 1;
    } catch (e) {
      console.warn('CoOwn admin check: Jira did not answer', e.message);
    }
  }
  // A Jira admin often holds no project permission, and the permission search does not always
  // evaluate global permissions, so the default admin groups count too.
  const groups = user.groups?.items || [];
  if (groups.some((g) => ADMIN_GROUP.test(String(g.name || '')))) return true;
  if (!answered && !user.groups) throw new JiraError(503, 'Could not check who administers the project');
  return false;
}

export async function getTransitions(issueId) {
  const res = await api
    .asApp()
    .requestJira(route`/rest/api/3/issue/${issueId}/transitions?expand=${'transitions.fields'}`, { headers: JSON_HEADERS });
  return (await json(res, 'Reading the transitions'))?.transitions || [];
}

export async function doTransition(issueId, transitionId) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}/transitions`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ transition: { id: transitionId } }),
  });
  return json(res, 'Closing the work item');
}

// ---------- As the calling user (bulk status change, completion) ----------

export async function getTransitionsAsUser(issueIdOrKey) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueIdOrKey}/transitions?expand=${'transitions.fields'}`, { headers: JSON_HEADERS });
  return (await json(res, 'Reading the transitions'))?.transitions || [];
}

export async function doTransitionAsUser(issueIdOrKey, transitionId) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueIdOrKey}/transitions`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ transition: { id: transitionId } }),
  });
  return json(res, 'Changing the status');
}

/** Number of work items a JQL finds for the calling user. */
export async function countIssues(jql) {
  const res = await api.asUser().requestJira(route`/rest/api/3/search/approximate-count`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ jql }),
  });
  return (await json(res, 'Counting work items'))?.count || 0;
}

/** All children (any status) of the given parents that the calling user can see: [{ id, key, done }]. */
export async function childrenAsUser(parentIds, limit) {
  const out = [];
  for (let i = 0; i < parentIds.length && out.length < limit; i += 50) {
    const ids = parentIds.slice(i, i + 50).map(Number).join(', ');
    let token = null;
    do {
      const page = await pageOf(api.asUser(), `parent in (${ids}) ORDER BY key ASC`, ['status'], Math.min(100, limit - out.length), token);
      out.push(...page.issues.map((it) => ({ id: it.id, key: it.key, done: it.fields?.status?.statusCategory?.key === 'done' })));
      token = page.nextPageToken;
    } while (token && out.length < limit);
  }
  return out;
}

const statusCache = new Map();

/** A status with its category, asked as the app. Cached for the life of the function. */
export async function getStatus(statusId) {
  if (!statusCache.has(statusId)) {
    const res = await api.asApp().requestJira(route`/rest/api/3/status/${statusId}`, { headers: JSON_HEADERS });
    statusCache.set(statusId, await json(res, 'Reading a status'));
  }
  return statusCache.get(statusId);
}

/** Of the given issue ids, the ones the calling user can view: Map id -> { key, summary }. */
export async function visibleIssues(issueIds) {
  const out = new Map();
  const ids = [...new Set(issueIds.map(String))];
  for (let i = 0; i < ids.length; i += 100) {
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ issueIdsOrKeys: ids.slice(i, i + 100), fields: ['summary'] }),
    });
    const body = await json(res, 'Reading work items');
    for (const it of body?.issues || []) out.set(String(it.id), { key: it.key, summary: it.fields?.summary || '' });
  }
  return out;
}

export async function addComment(issueId, adf) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}/comment`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ body: adf }),
  });
  return json(res, 'Adding the comment');
}

/** Quote a value for safe use inside JQL. */
export function jqlString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// ---------- Screens (Mini note placement) ----------
// Each function takes the client to call as: userClient() for an admin's click,
// appClient() for install and project events. Jira requires "Administer Jira" either way.

export const userClient = () => api.asUser();
export const appClient = () => api.asApp();

export async function getProject(client, projectIdOrKey) {
  const res = await client.requestJira(route`/rest/api/3/project/${projectIdOrKey}`, { headers: JSON_HEADERS });
  return json(res, 'Reading the project');
}

export async function listProjects(client, max) {
  const out = [];
  let startAt = 0;
  for (;;) {
    const res = await client.requestJira(route`/rest/api/3/project/search?startAt=${startAt}&maxResults=${50}`, { headers: JSON_HEADERS });
    const page = await json(res, 'Listing projects');
    out.push(...(page?.values || []));
    if (page?.isLast !== false || !page.values?.length || out.length >= max) return out.slice(0, max);
    startAt += page.values.length;
  }
}

/** Id of the issue type screen scheme a company-managed project uses, or null. */
export async function issueTypeScreenSchemeOf(client, projectId) {
  const res = await client.requestJira(route`/rest/api/3/issuetypescreenscheme/project?projectId=${projectId}`, { headers: JSON_HEADERS });
  const page = await json(res, 'Reading the project screen scheme');
  return page?.values?.[0]?.issueTypeScreenScheme?.id || null;
}

export async function screenSchemeIdsOf(client, issueTypeScreenSchemeId) {
  const ids = new Set();
  let startAt = 0;
  for (;;) {
    const res = await client.requestJira(
      route`/rest/api/3/issuetypescreenscheme/mapping?issueTypeScreenSchemeId=${issueTypeScreenSchemeId}&startAt=${startAt}&maxResults=${50}`,
      { headers: JSON_HEADERS },
    );
    const page = await json(res, 'Reading the screen scheme mapping');
    for (const v of page?.values || []) ids.add(String(v.screenSchemeId));
    if (page?.isLast !== false || !page.values?.length) return [...ids];
    startAt += page.values.length;
  }
}

export async function screenSchemes(client, ids) {
  const out = [];
  for (const id of ids) {
    const res = await client.requestJira(route`/rest/api/3/screenscheme?id=${id}`, { headers: JSON_HEADERS });
    out.push(...((await json(res, 'Reading a screen scheme'))?.values || []));
  }
  return out;
}

export async function screenTabs(client, screenId) {
  const res = await client.requestJira(route`/rest/api/3/screens/${screenId}/tabs`, { headers: JSON_HEADERS });
  return (await json(res, 'Reading the screen tabs')) || [];
}

export async function screenTabFields(client, screenId, tabId) {
  const res = await client.requestJira(route`/rest/api/3/screens/${screenId}/tabs/${tabId}/fields`, { headers: JSON_HEADERS });
  return (await json(res, 'Reading the screen fields')) || [];
}

export async function addScreenField(client, screenId, tabId, fieldId) {
  const res = await client.requestJira(route`/rest/api/3/screens/${screenId}/tabs/${tabId}/fields`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ fieldId }),
  });
  return json(res, 'Adding the field to the screen');
}

export async function moveScreenField(client, screenId, tabId, fieldId, after) {
  const res = await client.requestJira(route`/rest/api/3/screens/${screenId}/tabs/${tabId}/fields/${fieldId}/move`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ after }),
  });
  return json(res, 'Moving the field on the screen');
}
