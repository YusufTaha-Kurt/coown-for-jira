// Pure helpers for putting the Mini note field on a company-managed project's screens.

export const MAX_PROJECTS = 100;

/** Unique screen ids (default, create, edit, view) of a list of screen schemes. */
export function screenIdsOf(screenSchemes) {
  const ids = new Set();
  for (const scheme of screenSchemes || []) {
    for (const id of Object.values(scheme?.screens || {})) {
      if (id !== null && id !== undefined) ids.add(String(id));
    }
  }
  return [...ids];
}

/**
 * What to do with one screen.
 * tabs: [{ id, fields: [{ id }] }] in screen order.
 * Returns { action: 'already' } | { action: 'add', tabId, after } | { action: 'skip', reason }.
 */
export function planScreen(tabs, fieldId) {
  if (!tabs?.length) return { action: 'skip', reason: 'the screen has no tabs' };
  if (tabs.some((t) => (t.fields || []).some((f) => f.id === fieldId))) return { action: 'already' };
  const first = tabs[0];
  const hasDescription = (first.fields || []).some((f) => f.id === 'description');
  return { action: 'add', tabId: String(first.id), after: hasDescription ? 'description' : null };
}

/** Company-managed ("classic") projects can be configured through screens; team-managed cannot. */
export const isCompanyManaged = (project) => project?.style === 'classic' || project?.simplified === false;

export function emptyResult() {
  return { added: 0, already: 0, skipped: [], errors: [] };
}

export function addOutcome(result, screenId, outcome) {
  if (outcome.action === 'added') result.added += 1;
  else if (outcome.action === 'already') result.already += 1;
  else if (outcome.action === 'skip') result.skipped.push({ screenId, reason: outcome.reason });
  else result.errors.push({ screenId, error: outcome.error });
  return result;
}

/** One-line summary for the Settings tab. */
export function describeResult(result) {
  if (result.status === 'team-managed') {
    return 'This is a team-managed project: add Mini note under Project settings → Work types → fields. Jira does not let apps change those screens.';
  }
  if (result.status === 'no-field') return 'The Mini note field does not exist yet. Try again in a minute.';
  const parts = [];
  if (result.added) parts.push(`added to ${result.added} screen${result.added === 1 ? '' : 's'}`);
  if (result.already) parts.push(`already on ${result.already} screen${result.already === 1 ? '' : 's'}`);
  if (result.skipped.length) parts.push(`${result.skipped.length} skipped`);
  if (result.errors.length) parts.push(`${result.errors.length} failed: ${result.errors[0].error}`);
  const text = parts.join(', ') || 'no screens found for this project';
  return `Mini note: ${text}.`;
}
