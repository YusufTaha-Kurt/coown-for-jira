// Completion log. Every move into or out of a done status is written to the item's
// tamper-evident audit chain and to a rolling per-project index, whatever made the move.
// Nothing here edits or deletes an entry.
import * as jira from './jira.js';
import { makeMark, methodFor, statusChange, transitionKind, viewIndex, KINDS } from './core/donelog.js';
import { appendAudit, clearDoneMark, loadDoneIndex, loadDoneMark, pushDoneIndex, setDoneMark, readAudit } from './store.js';

/** Write one entry. issue: { id, key, summary?, projectId }. */
export async function record(issue, { actor, kind, from, to, method }) {
  const at = new Date().toISOString();
  await appendAudit(issue.id, { actor, action: kind, details: { from, to, method } });
  if (issue.projectId) {
    await pushDoneIndex(issue.projectId, {
      issueId: String(issue.id), key: issue.key, summary: issue.summary || '', actor, at, kind, from, to, method,
    });
  }
}

/** CoOwn is about to move this item itself and will write the entry (bulk, cascade). */
export const markOwnMove = (issueId, method, actor) => setDoneMark(issueId, makeMark(method, actor, true));
/** CoOwn allowed a move it does not perform (admin closing an unfinished item): the trigger writes it. */
export const markAllowedMove = (issueId, method, actor) => setDoneMark(issueId, makeMark(method, actor, false));
export const clearMark = (issueId) => clearDoneMark(issueId);

/** Record a move CoOwn just made, if it crossed the done line. Never throws. */
export async function recordOwnMove(issue, { actor, method, fromStatus, toStatus }) {
  try {
    const kind = transitionKind(fromStatus?.statusCategory?.key, toStatus?.statusCategory?.key);
    if (kind) await record(issue, { actor, kind, from: fromStatus?.name || '', to: toStatus?.name || '', method });
  } catch (e) {
    console.error('CoOwn completion log: could not record', issue.key, e.message);
  }
}

async function accountType(actorId) {
  if (!actorId) return null;
  try {
    return (await jira.getUser(actorId))?.accountType || null;
  } catch {
    return null;
  }
}

/** From the issue-updated trigger. Returns the written entry fields, or null. */
export async function handleEvent(event) {
  const change = statusChange(event);
  if (!change) return null;
  const [from, to] = await Promise.all([
    change.fromId ? jira.getStatus(change.fromId) : null,
    jira.getStatus(change.toId),
  ]);
  const kind = transitionKind(from?.statusCategory?.key, to?.statusCategory?.key);
  if (!kind) return null;
  const issueId = String(event.issue.id);
  const mark = await loadDoneMark(issueId);
  const how = methodFor({ mark, actorId: event.atlassianId, accountType: await accountType(event.atlassianId) });
  if (mark) await clearDoneMark(issueId);
  if (how.skip) return null;
  const fields = event.issue.fields || {};
  const entry = { actor: how.actor, kind, from: change.fromName || from?.name || '', to: change.toName || to?.name || '', method: how.method };
  await record({ id: issueId, key: event.issue.key, summary: fields.summary, projectId: fields.project?.id }, entry);
  return entry;
}

/** The project log for the calling user: only items they can view, newest first. */
export async function projectLog(projectId, kind = 'all', limit = 100) {
  if (kind !== 'all' && !KINDS.includes(kind)) kind = 'all';
  const index = (await loadDoneIndex(projectId)).filter((e) => kind === 'all' || e.kind === kind);
  const visible = await jira.visibleIssues(index.map((e) => e.issueId));
  const entries = viewIndex(index, { kind, visibleIds: new Set(visible.keys()), limit }).map((e) => ({
    ...e,
    key: visible.get(String(e.issueId)).key,
    summary: visible.get(String(e.issueId)).summary,
  }));
  const names = await jira.displayNames(entries.map((e) => e.actor));
  return { entries: entries.map((e) => ({ ...e, actorName: e.actor ? names[e.actor] || e.actor : 'unknown' })) };
}

/** The log of one item, from its audit chain (the caller checked the user can view it). */
export async function issueLog(issueId, limit = 50) {
  const { entries, verification } = await readAudit(issueId, 500);
  const log = entries.filter((e) => KINDS.includes(e.action)).slice(0, limit);
  const names = await jira.displayNames(log.map((e) => e.actor));
  return {
    intact: verification.ok !== false,
    entries: log.map((e) => ({ at: e.at, kind: e.action, by: e.actor ? names[e.actor] || e.actor : 'unknown', ...e.details })),
  };
}
