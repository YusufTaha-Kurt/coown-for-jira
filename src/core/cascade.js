// Pure logic for "cascade complete": closing open descendants when a parent is done.
export const MAX_DEPTH = 3;
export const MAX_ITEMS = 200;
const MAX_LISTED = 50; // Jira limits the size of a comment
const MAX_REASON = 200;

/** What to look at for an avi:jira:updated:issue event, or null when it must be ignored. */
export function cascadeRequest(event) {
  if (!event || event.selfGenerated) return null;
  const changed = (event.changelog?.items || []).some((i) => i.fieldId === 'status' || i.field === 'status');
  if (!changed || !event.issue?.id || !event.atlassianId) return null;
  return { issueId: String(event.issue.id), actorId: event.atlassianId };
}

export const isDone = (status) => status?.statusCategory?.key === 'done';

/**
 * Collect open descendants breadth-first.
 * fetchOpenChildren(parentIds, limit) -> [{ id, key }]
 */
export async function collectDescendants(rootId, fetchOpenChildren, { maxDepth = MAX_DEPTH, maxItems = MAX_ITEMS } = {}) {
  const seen = new Set([String(rootId)]);
  const items = [];
  let level = [String(rootId)];
  for (let depth = 1; depth <= maxDepth && level.length; depth += 1) {
    // Ask for one more than we may keep, to know whether anything was left out.
    const children = await fetchOpenChildren(level, maxItems - items.length + 1);
    const next = [];
    for (const child of children) {
      const id = String(child.id);
      if (seen.has(id)) continue;
      if (items.length >= maxItems) return { items, truncated: true };
      seen.add(id);
      items.push({ id, key: child.key, depth, summary: child.summary, status: child.status });
      next.push(id);
    }
    level = next;
  }
  return { items, truncated: false };
}

/** Deepest first, so a child is closed before its own parent. */
export function deepestFirst(items) {
  return [...items].sort((a, b) => b.depth - a.depth);
}

/**
 * Why a child must not be touched for the acting person, or null when it may be closed.
 * Each answer is true, false, or null when Jira could not tell: anything but true blocks.
 * Until we know the person may view an item, its key must not appear in the comment.
 */
export function accessProblem({ canView, canTransition }) {
  if (canView === null) return { outcome: 'unchecked' };
  if (!canView) return { outcome: 'hidden' };
  if (canTransition === null) return { outcome: 'skipped', reason: 'permission check failed' };
  if (!canTransition) return { outcome: 'skipped', reason: 'the person who closed the parent may not transition it' };
  return null;
}

/** Pick the transition that closes a child: { transition } or { reason }. */
export function chooseDoneTransition(transitions, preferredStatus) {
  const closing = (transitions || []).filter((t) => isDone(t.to));
  if (!closing.length) return { reason: 'no transition to a done status from its current status' };
  const wanted = String(preferredStatus || '').toLowerCase();
  const pick = closing.find((t) => String(t.to.name || '').toLowerCase() === wanted) || closing[0];
  const required = Object.entries(pick.fields || {})
    .filter(([, f]) => f?.required && !f.hasDefaultValue)
    .map(([id, f]) => f.name || id);
  if (required.length) return { reason: `the transition needs these fields filled in: ${required.join(', ')}` };
  return { transition: pick };
}

/** Readable text from a Jira error body ({ errorMessages, errors }) or a fallback. */
export function jiraErrorText(body, fallback = 'Jira refused the transition') {
  let parsed = body;
  if (typeof body === 'string') {
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = null;
    }
  }
  const parts = [...(parsed?.errorMessages || []), ...Object.values(parsed?.errors || {})].filter(Boolean).map(String);
  return (parts.join(' ') || fallback).replace(/\s+/g, ' ').trim().slice(0, MAX_REASON);
}

export function summarize(results) {
  const by = (outcome) => results.filter((r) => r.outcome === outcome);
  const brief = ({ key, reason }) => ({ key, reason });
  return {
    closed: by('closed').map((r) => r.key),
    skipped: by('skipped').map(brief),
    failed: by('failed').map(brief),
    hidden: by('hidden').length,
    unchecked: by('unchecked').length,
  };
}

const text = (t) => ({ type: 'text', text: t });
const paragraph = (t) => ({ type: 'paragraph', content: [text(t)] });
const items = (n) => `${n} open child item${n === 1 ? '' : 's'}`;

/** The comment left on the parent, as an Atlassian Document Format document. */
export function cascadeComment({ parentKey, statusName, summary, truncated = false, force = null }) {
  const { closed, skipped, failed, hidden, unchecked } = summary;
  const content = [];
  if (force && closed.length) {
    // force: { adminName, forced: [{ key, names: [...] }] } for an admin force close.
    content.push(
      paragraph(
        `CoOwn: ${parentKey} moved to ${statusName}. Closed by project admin ${force.adminName} (admin force close): ` +
          `${closed.length} child item${closed.length === 1 ? '' : 's'}: ${closed.join(', ')}.`,
      ),
    );
    const forced = force.forced || [];
    if (forced.length) {
      const listed = forced.slice(0, MAX_LISTED).map((f) => `${f.key} (${f.names.join(', ')})`);
      if (forced.length > MAX_LISTED) listed.push(`and ${forced.length - MAX_LISTED} more`);
      content.push(paragraph(`Including ${forced.length} that still had unfinished co-owner work: ${listed.join(', ')}.`));
    }
  } else {
    content.push(
      paragraph(
        closed.length
          ? `CoOwn: ${parentKey} moved to ${statusName}, so ${items(closed.length)} closed too: ${closed.join(', ')}.`
          : `CoOwn: ${parentKey} moved to ${statusName}, but no open child item could be closed.`,
      ),
    );
  }
  const notClosed = [...failed, ...skipped];
  if (notClosed.length) {
    content.push(paragraph(`Not closed (${notClosed.length}):`));
    const lines = notClosed.slice(0, MAX_LISTED).map((r) => `${r.key}: ${r.reason}`);
    if (notClosed.length > MAX_LISTED) lines.push(`and ${notClosed.length - MAX_LISTED} more`);
    content.push({ type: 'bulletList', content: lines.map((l) => ({ type: 'listItem', content: [paragraph(l)] })) });
  }
  if (hidden) {
    content.push(paragraph(`${hidden} more not closed: the person who moved ${parentKey} cannot view them.`));
  }
  if (unchecked) content.push(paragraph(`${unchecked} more not closed: permission check failed.`));
  if (truncated) content.push(paragraph(`Only the first ${MAX_ITEMS} open child items were processed.`));
  return { type: 'doc', version: 1, content };
}
