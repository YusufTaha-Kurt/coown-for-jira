// Bulk status change from the Tasks tab. Everything runs as the calling user, so Jira's
// permissions and workflow validators (CoOwn's lock included) decide each item.
import * as jira from './jira.js';
import { bulkRequest, pickTransition, TARGETS } from './core/bulk.js';
import { loadTeam, appendAudit } from './store.js';

async function changeOne(key, target, projectKey, actorId) {
  try {
    const issue = await jira.getIssue(key, 'status,project');
    if (issue.fields.project?.key !== projectKey) return { key, outcome: 'skipped', reason: 'not in this project' };
    const from = issue.fields.status;
    if (from?.statusCategory?.key === TARGETS[target].category) return { key, outcome: 'unchanged', status: from.name };
    const choice = pickTransition(await jira.getTransitionsAsUser(issue.id), target);
    if (choice.reason) return { key, outcome: 'skipped', reason: choice.reason };
    await jira.doTransitionAsUser(issue.id, choice.transition.id);
    const team = await loadTeam(issue.id);
    if (team.members.length) {
      await appendAudit(issue.id, {
        actor: actorId,
        action: 'bulk_status',
        details: { from: from?.name || '', to: choice.transition.to.name, target },
      });
    }
    return { key, outcome: 'changed', status: choice.transition.to.name };
  } catch (e) {
    if (!(e instanceof jira.JiraError)) console.error('CoOwn bulk status error', e);
    const reason = e instanceof jira.JiraError && (e.status === 404 || e.status === 403) ? 'you cannot view it' : e.detail || 'unexpected error';
    return { key, outcome: 'failed', reason };
  }
}

export async function bulkStatus(projectKey, keys, target, actorId) {
  const request = bulkRequest(keys, target);
  const results = [];
  // One at a time: a later item may depend on an earlier one (e.g. a cascade), and it keeps us within rate limits.
  for (const key of request.keys) results.push(await changeOne(key, request.target, projectKey, actorId));
  return { target: TARGETS[request.target].label, results };
}
