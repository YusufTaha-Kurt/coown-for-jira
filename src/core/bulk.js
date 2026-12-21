// Bulk status change from the Tasks tab: pure helpers.
import { TeamError } from './model.js';

export const BULK_LIMIT = 50;

// Targets are status categories, so they work whatever the workflow calls its statuses.
// The names only break ties when several transitions lead to the same category.
export const TARGETS = Object.freeze({
  done: { category: 'done', label: 'Done', names: ['done', 'tamam', 'tamamlandı', 'closed', 'resolved', 'bitti'] },
  progress: {
    category: 'indeterminate',
    label: 'In progress',
    names: ['in progress', 'devam ediyor', 'ilerliyor', 'start progress', 'işleme başla'],
  },
});

const KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

/** Validate a request from the page: { keys, target } with unique keys, at most BULK_LIMIT. */
export function bulkRequest(keys, target) {
  if (typeof target !== 'string' || !Object.hasOwn(TARGETS, target)) throw new TeamError('BAD_INPUT', 'Choose In progress or Done.');
  const list = [...new Set((Array.isArray(keys) ? keys : []).map((k) => String(k).trim().toUpperCase()))];
  if (!list.length) throw new TeamError('BAD_INPUT', 'Select at least one work item.');
  if (list.length > BULK_LIMIT) throw new TeamError('BAD_INPUT', `Select at most ${BULK_LIMIT} work items at a time.`);
  if (list.some((k) => !KEY.test(k))) throw new TeamError('BAD_INPUT', 'That is not a work item key.');
  return { keys: list, target };
}

const lower = (s) => String(s || '').trim().toLowerCase();

/** Pick the transition into the target category: { transition } or { reason }. */
export function pickTransition(transitions, target) {
  const { category, names } = TARGETS[target];
  const matching = (transitions || []).filter((t) => t.to?.statusCategory?.key === category);
  if (!matching.length) return { reason: 'no transition' };
  const pick =
    matching.find((t) => names.includes(lower(t.to.name))) || matching.find((t) => names.includes(lower(t.name))) || matching[0];
  const required = Object.entries(pick.fields || {})
    .filter(([, f]) => f?.required && !f.hasDefaultValue)
    .map(([id, f]) => f.name || id);
  if (required.length) return { reason: `needs these fields filled in: ${required.join(', ')}` };
  return { transition: pick };
}

/** One line of the result list, e.g. "DEMO-4 → Tamam ✓" or "DEMO-2 ✗ CoOwn: …". */
export function resultLine(r) {
  if (r.outcome === 'changed') return `${r.key} → ${r.status} ✓`;
  if (r.outcome === 'unchanged') return `${r.key} already ${r.status}`;
  return `${r.key} ✗ ${r.reason}`;
}
