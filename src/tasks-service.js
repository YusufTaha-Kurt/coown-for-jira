// Project page: the Tasks tab (with mini notes) and the project settings.
import * as jira from './jira.js';
import { AccessError } from './service.js';
import { findMiniNoteFieldId, toTaskRow } from './core/mininote.js';
import { applySettings } from './core/settings.js';
import { cachedFieldId, cacheFieldId, loadSettings, saveSettings } from './store.js';

const PAGE_SIZE = 50;

/** Id of the mini note field, or null. Never fails: a missing note must not hide the rest. */
export async function miniNoteFieldId() {
  try {
    const cached = await cachedFieldId();
    if (cached) return cached;
    const id = findMiniNoteFieldId(await jira.listFields(), jira.environmentId());
    if (id) await cacheFieldId(id);
    return id;
  } catch (e) {
    console.warn('CoOwn: mini note field lookup failed', e.message);
    return null;
  }
}

/** Top-level work items of a project, as the calling user. */
export async function projectTasks(projectKey, nextPageToken) {
  const fieldId = await miniNoteFieldId();
  const fields = ['summary', 'status', 'subtasks', fieldId].filter(Boolean);
  const where = `project = ${jira.jqlString(projectKey)} AND issuetype not in subTaskIssueTypes()`;
  const search = (order) => jira.searchPage(`${where} ORDER BY ${order}`, fields, PAGE_SIZE, nextPageToken);
  let page;
  try {
    page = await search('Rank ASC');
  } catch (e) {
    // Sites without Jira Software have no Rank field.
    if (!(e instanceof jira.JiraError && e.status === 400)) throw e;
    page = await search('created DESC');
  }
  return { tasks: page.issues.map((it) => toTaskRow(it, fieldId)), nextPageToken: page.nextPageToken };
}

export async function readSettings(projectId) {
  const [settings, canEdit] = await Promise.all([loadSettings(projectId), jira.canAdministerProject(projectId)]);
  return { settings, canEdit };
}

export async function requireSettingsAdmin(projectId) {
  if (!(await jira.canAdministerProject(projectId))) {
    throw new AccessError('FORBIDDEN', 'Only project or Jira administrators can change these settings.');
  }
}

export async function changeSettings(projectId, change) {
  await requireSettingsAdmin(projectId);
  const settings = await saveSettings(projectId, applySettings(await loadSettings(projectId), change));
  return { settings, canEdit: true };
}
