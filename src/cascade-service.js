// "Cascade complete": when a parent work item is done, its open descendants are closed too.
// Runs without a user session, so it checks what the person who moved the parent may do
// on every child before it acts as the app.
//
// "Admin force close": when that person is a project admin or Jira admin and the project
// allows it, children whose co-owners have not finished are closed as well. The CoOwn
// validator lets each of those transitions through by a short-lived bypass record.
import * as jira from './jira.js';
import * as C from './core/cascade.js';
import { completionState } from './core/model.js';
import { makeBypass } from './core/bypass.js';
import { loadSettings, loadTeam, appendAudit, setBypass, clearBypass } from './store.js';
import * as donelog from './donelog-service.js';

/** The parent and its project settings, if it is (still) done and the project has the feature on. */
async function eligibleParent(issueId) {
  const parent = await jira.getIssueAsApp(issueId, 'status,project');
  if (!C.isDone(parent.fields.status)) return null;
  const settings = await loadSettings(parent.fields.project.id);
  return settings.cascadeDone ? { parent, settings } : null;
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

async function accessFor(item, actorId, force) {
  const canView = await ask(() => jira.userCanViewIssue(item.key, actorId));
  // An admin force close only needs the admin to see the item; the admin's authority does the rest.
  if (force) return C.accessProblem({ canView, canTransition: true });
  const canTransition = canView ? await ask(() => jira.userCanTransition(item.key, actorId)) : false;
  return C.accessProblem({ canView, canTransition });
}

/** log: { actor, method, projectId } for the completion log. */
async function closeOne(item, statusName, log) {
  try {
    const choice = C.chooseDoneTransition(await jira.getTransitions(item.id), statusName);
    if (choice.reason) return { key: item.key, outcome: 'skipped', reason: choice.reason };
    await donelog.markOwnMove(item.id, log.method, log.actor);
    try {
      // Workflow validators still apply here, including CoOwn's own "all co-owners finished".
      await jira.doTransition(item.id, choice.transition.id);
    } catch (e) {
      await donelog.clearMark(item.id);
      throw e;
    }
    await donelog.recordOwnMove(
      { id: item.id, key: item.key, summary: item.summary, projectId: log.projectId },
      { actor: log.actor, method: log.method, fromStatus: item.status || { name: '', statusCategory: { key: 'new' } }, toStatus: choice.transition.to },
    );
    return { key: item.key, outcome: 'closed' };
  } catch (e) {
    if (!(e instanceof jira.JiraError)) console.error('CoOwn cascade error', e);
    return { key: item.key, outcome: 'failed', reason: e.detail || 'unexpected error' };
  }
}

/** Close one child in force mode: the validator is told to let this transition through. */
async function forceCloseOne(item, statusName, actorId, parentKey, projectId) {
  const team = await loadTeam(item.id);
  const state = completionState(team);
  await setBypass(item.id, makeBypass(actorId, parentKey));
  let result;
  try {
    result = await closeOne(item, statusName, { actor: actorId, method: state.complete ? 'cascade' : 'admin_force', projectId });
  } finally {
    await clearBypass(item.id);
  }
  if (result.outcome === 'closed' && !state.complete) {
    await appendAudit(item.id, {
      actor: actorId,
      action: 'admin_force_close',
      details: { parent: parentKey, unfinished: state.pending, needsReview: state.needsReview },
    });
    return { ...result, unfinished: state.pending, needsReview: state.needsReview };
  }
  return result;
}

async function isForce(parent, settings, actorId) {
  if (!settings.adminForceClose) return false;
  const admin = await ask(() => jira.userIsProjectAdmin(parent.fields.project.key, actorId));
  console.log(`CoOwn cascade ${parent.key}: admin force close ${admin === true ? 'on' : 'off'} (admin check: ${admin})`);
  return admin === true;
}

export async function cascadeDone({ issueId, actorId }) {
  const eligible = await eligibleParent(issueId); // it may have been reopened while queued
  if (!eligible) return null;
  const { parent, settings } = eligible;
  const { items, truncated } = await C.collectDescendants(parent.id, jira.openChildren);
  if (!items.length) return null;

  const force = await isForce(parent, settings, actorId);
  const statusName = parent.fields.status.name;
  const results = [];
  // One at a time: the order matters and it keeps us within Jira's rate limits.
  for (const item of C.deepestFirst(items)) {
    const problem = await accessFor(item, actorId, force);
    if (problem) results.push({ key: item.key, ...problem });
    else {
      const projectId = parent.fields.project.id;
      results.push(
        force
          ? await forceCloseOne(item, statusName, actorId, parent.key, projectId)
          : await closeOne(item, statusName, { actor: actorId, method: 'cascade', projectId }),
      );
    }
  }

  const summary = C.summarize(results);
  const forcedResults = results.filter((r) => r.unfinished);
  let forceInfo = null;
  if (force) {
    const names = await jira.displayNames([actorId, ...forcedResults.flatMap((r) => r.unfinished)]);
    forceInfo = {
      adminName: names[actorId] || actorId,
      forced: forcedResults.map((r) => ({
        key: r.key,
        names: [...r.unfinished.map((id) => names[id] || id), ...(r.needsReview ? ['review pending'] : [])],
      })),
    };
  }

  // Record first: the audit entry must not depend on the comment being accepted.
  const team = await loadTeam(parent.id);
  if (team.members.length) {
    await appendAudit(parent.id, {
      actor: actorId,
      action: 'cascade_complete',
      details: { ...summary, truncated, ...(force ? { force: true, forced: forcedResults.map((r) => r.key) } : {}) },
    });
  }
  await jira.addComment(parent.id, C.cascadeComment({ parentKey: parent.key, statusName, summary, truncated, force: forceInfo }));
  return { ...summary, force };
}
