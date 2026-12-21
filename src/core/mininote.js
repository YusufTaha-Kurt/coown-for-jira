// Pure helpers for the "Mini note" custom field and the Tasks tab.
export const MINI_NOTE_KEY = 'coown-mini-note';
export const MINI_NOTE_MAX = 140; // keep in step with the validation expression in manifest.yml

/** Text to show for a stored field value, or null when there is no note. */
export function noteText(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text.slice(0, MINI_NOTE_MAX) : null;
}

/**
 * Find the field id (customfield_NNNNN) of this app's mini note field.
 * The same app can be installed from several environments on one site; each brings its
 * own field, so prefer the one whose extension key contains our environment id.
 */
export function findMiniNoteFieldId(fields, environmentId = null) {
  const matches = (fields || []).filter((f) => String(f?.schema?.custom || '').endsWith(`/${MINI_NOTE_KEY}`));
  const own = environmentId && matches.find((f) => f.schema.custom.includes(environmentId));
  return (own || matches[0])?.id || null;
}

export function subtaskProgress(subtasks) {
  const list = subtasks || [];
  return {
    done: list.filter((s) => s?.fields?.status?.statusCategory?.key === 'done').length,
    total: list.length,
  };
}

/** One row of the Tasks tab from a Jira search result. */
export function toTaskRow(issue, fieldId) {
  const f = issue.fields || {};
  return {
    key: issue.key,
    summary: f.summary || '',
    status: f.status?.name || '',
    statusCategory: f.status?.statusCategory?.key || 'undefined',
    subtasks: subtaskProgress(f.subtasks),
    miniNote: fieldId ? noteText(f[fieldId]) : null,
  };
}
