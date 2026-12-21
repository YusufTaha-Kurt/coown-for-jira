// Completion log: who moved a work item into or out of a done status, when and how. Pure helpers.
export const DONE_INDEX_MAX = 500;
export const MARK_TTL_MS = 120000;
export const KINDS = ['completed', 'reopened'];
export const METHODS = ['manual', 'automation', 'bulk', 'cascade', 'admin_force'];

/** The status item of an issue-updated event: { fromId, toId, fromName, toName } or null. */
export function statusChange(event) {
  if (!event || event.selfGenerated || !event.issue?.id) return null;
  const item = (event.changelog?.items || []).find((i) => i.fieldId === 'status' || i.field === 'status');
  if (!item || !item.to || String(item.from ?? '') === String(item.to)) return null;
  return {
    fromId: item.from ? String(item.from) : null,
    toId: String(item.to),
    fromName: item.fromString || '',
    toName: item.toString || '',
  };
}

/** 'completed' when entering the done category, 'reopened' when leaving it, else null. */
export function transitionKind(fromCategory, toCategory) {
  const wasDone = fromCategory === 'done';
  const isDone = toCategory === 'done';
  if (!wasDone && isDone) return 'completed';
  if (wasDone && !isDone) return 'reopened';
  return null;
}

export const makeMark = (method, actor, logged, now = Date.now()) => ({ method, actor, logged, expires: now + MARK_TTL_MS });
export const markValid = (mark, now = Date.now()) => Boolean(mark?.method) && Number(mark.expires) > now;

/**
 * How a change happened, as seen by the trigger: { method, actor, skip }.
 * A valid mark from CoOwn wins. A mark with logged: true means CoOwn already wrote the entry.
 */
export function methodFor({ mark, actorId, accountType, now = Date.now() }) {
  if (markValid(mark, now)) return { method: mark.method, actor: mark.actor || actorId || null, skip: Boolean(mark.logged) };
  if (!actorId || (accountType && accountType !== 'atlassian')) return { method: 'automation', actor: actorId || null, skip: false };
  return { method: 'manual', actor: actorId, skip: false };
}

/** Newest first, at most max. Never edits existing entries. */
export function pushIndex(list, entry, max = DONE_INDEX_MAX) {
  return [entry, ...(Array.isArray(list) ? list : [])].slice(0, max);
}

/** Entries of the index for a viewer: filter by kind, keep only visible items, newest first. */
export function viewIndex(list, { kind = 'all', visibleIds, limit = 100 }) {
  return (list || [])
    .filter((e) => kind === 'all' || e.kind === kind)
    .filter((e) => visibleIds.has(String(e.issueId)))
    .slice(0, limit);
}

export const METHOD_LABEL = {
  manual: 'manual',
  automation: 'app or automation',
  bulk: 'bulk',
  cascade: 'with its parent',
  admin_force: 'admin force close',
};
