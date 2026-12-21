// Per-project settings. Stored values are partial; defaults fill the gaps.
import { TeamError } from './model.js';

export const DEFAULT_SETTINGS = Object.freeze({ cascadeDone: true, adminForceClose: true });
const KEYS = Object.keys(DEFAULT_SETTINGS);

export function withDefaults(stored) {
  return Object.fromEntries(
    KEYS.map((k) => [k, typeof stored?.[k] === 'boolean' ? stored[k] : DEFAULT_SETTINGS[k]]),
  );
}

/** Apply a change request on top of the stored settings; unknown keys are dropped. */
export function applySettings(stored, change) {
  const given = KEYS.filter((k) => change && k in change);
  if (!given.length || given.some((k) => typeof change[k] !== 'boolean')) {
    throw new TeamError('BAD_INPUT', 'The setting must be on or off.');
  }
  return { ...withDefaults(stored), ...Object.fromEntries(given.map((k) => [k, change[k]])) };
}
