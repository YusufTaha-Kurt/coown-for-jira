// "Cascade complete": when a parent work item is done, its open descendants are closed too.
// Runs without a user session, so it checks what the person who moved the parent may do
// on every child before it acts as the app.
import * as jira from './jira.js';
import * as C from './core/cascade.js';
import { loadSettings, loadTeam, appendAudit } from './store.js';

/** The parent, if it is (still) in a done status and the project has the feature on. */
async function eligibleParent(issueId) {
  const parent = await jira.getIssueAsApp(issueId, 'status,project');
  if (!C.isDone(parent.fields.status)) return null;
  const settings = await loadSettings(parent.fields.project.id);
  return settings.cascadeDone ? parent : null;
}

/** Decide in the trigger whether an event needs a cascade: { issueId, actorId } or null. */
export async function acceptEvent(event) {
  const request = C.cascadeRequest(event);
  if (!request) return null;
  return (await eligibleParent(request.issueId)) ? request : null;
}

/** true / false, or null when Jira could not answer. */
async function ask(lookup) {
  try {
    return await lookup();
  } catch (e) {
    console.error('CoOwn cascade: permission check failed', e.message);
    return null;
  }
}

async function accessFor(item, actorId) {
  const canView = await ask(() => jira.userCanViewIssue(item.key, actorId));
  const canTransition = canView ? await ask(() => jira.userCanTransition(item.key, actorId)) : false;
  return C.accessProblem({ canView, canTransition });
}

async function closeOne(item, statusName) {
  try {
    const choice = C.chooseDoneTransition(await jira.getTransitions(item.id), statusName);
    if (choice.reason) return { key: item.key, outcome: 'skipped', reason: choice.reason };
    // Workflow validators still apply here, including CoOwn's own "all co-owners finished".
    await jira.doTransition(item.id, choice.transition.id);
    return { key: item.key, outcome: 'closed' };
  } catch (e) {
    if (!(e instanceof jira.JiraError)) console.error('CoOwn cascade error', e);
    return { key: item.key, outcome: 'failed', reason: e.detail || 'unexpected error' };
  }
}

export async function cascadeDone({ issueId, actorId }) {
  const parent = await eligibleParent(issueId); // it may have been reopened while queued
  if (!parent) return null;
  const { items, truncated } = await C.collectDescendants(parent.id, jira.openChildren);
  if (!items.length) return null;

  const statusName = parent.fields.status.name;
  const results = [];
  // One at a time: the order matters and it keeps us within Jira's rate limits.
  for (const item of C.deepestFirst(items)) {
    const problem = await accessFor(item, actorId);
    results.push(problem ? { key: item.key, ...problem } : await closeOne(item, statusName));
  }

  const summary = C.summarize(results);
  // Record first: the audit entry must not depend on the comment being accepted.
  const team = await loadTeam(parent.id);
  if (team.members.length) {
    await appendAudit(parent.id, { actor: actorId, action: 'cascade_complete', details: { ...summary, truncated } });
  }
  await jira.addComment(parent.id, C.cascadeComment({ parentKey: parent.key, statusName, summary, truncated }));
  return summary;
}
