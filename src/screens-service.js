// Put the Mini note field on the screens of company-managed projects, so people can
// fill it in on the create screen and in the work item without an admin's help.
// Jira requires the "Administer Jira" permission for every step. From the Settings tab
// this runs as the admin who clicked (asUser); from install and project events as the app.
import * as jira from './jira.js';
import * as S from './core/screens.js';
import { miniNoteFieldId } from './tasks-service.js';

async function ensureScreen(client, screenId, fieldId) {
  try {
    const tabs = await jira.screenTabs(client, screenId);
    const withFields = [];
    for (const tab of tabs) withFields.push({ id: tab.id, fields: await jira.screenTabFields(client, screenId, tab.id) });
    const plan = S.planScreen(withFields, fieldId);
    if (plan.action !== 'add') return plan;
    await jira.addScreenField(client, screenId, plan.tabId, fieldId);
    if (plan.after) {
      // Placement is a nicety: the field is on the screen even if this fails.
      await jira.moveScreenField(client, screenId, plan.tabId, fieldId, plan.after).catch((e) => {
        console.warn('CoOwn: could not move Mini note after Description', e.message);
      });
    }
    return { action: 'added' };
  } catch (e) {
    return { action: 'error', error: e.detail || e.message };
  }
}

/** Screens of one company-managed project. */
async function projectScreens(client, projectId) {
  const schemeId = await jira.issueTypeScreenSchemeOf(client, projectId);
  if (!schemeId) return [];
  const screenSchemeIds = await jira.screenSchemeIdsOf(client, schemeId);
  return S.screenIdsOf(await jira.screenSchemes(client, screenSchemeIds));
}

/**
 * Make sure Mini note is on every screen of the given projects. Safe to run again.
 * Returns { status, added, already, skipped, errors }.
 */
export async function ensureMiniNoteOnScreens(projectIds, { asUser = false } = {}) {
  const client = asUser ? jira.userClient() : jira.appClient();
  const result = S.emptyResult();
  const fieldId = await miniNoteFieldId();
  if (!fieldId) return { status: 'no-field', ...result };

  const projects = [];
  for (const id of projectIds.slice(0, S.MAX_PROJECTS)) projects.push(await jira.getProject(client, id));
  const classic = projects.filter(S.isCompanyManaged);
  if (!classic.length) return { status: projects.length ? 'team-managed' : 'no-project', ...result };

  const screens = new Set(); // projects often share screens: visit each one once
  for (const p of classic) {
    try {
      for (const id of await projectScreens(client, p.id)) screens.add(id);
    } catch (e) {
      result.errors.push({ project: p.key, error: e.detail || e.message });
    }
  }
  for (const screenId of screens) S.addOutcome(result, screenId, await ensureScreen(client, screenId, fieldId));
  return { status: 'done', ...result };
}

/** Every company-managed project the app can see (at most MAX_PROJECTS). */
export async function allCompanyManagedProjectIds() {
  const projects = await jira.listProjects(jira.appClient(), S.MAX_PROJECTS);
  return projects.filter(S.isCompanyManaged).map((p) => String(p.id));
}
