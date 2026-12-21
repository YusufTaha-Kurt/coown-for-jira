// Per-project settings. Stored values are partial; defaults fill the gaps.
import { TeamError } from './model.js';

export const DEFAULT_SETTINGS = Object.freeze({ cascadeDone: true });

export function withDefaults(stored) {
  return {
    cascadeDone: typeof stored?.cascadeDone === 'boolean' ? stored.cascadeDone : DEFAULT_SETTINGS.cascadeDone,
  };
}

/** Apply a change request on top of the stored settings; unknown keys are dropped. */
export function applySettings(stored, change) {
  if (typeof change?.cascadeDone !== 'boolean') {
    throw new TeamError('BAD_INPUT', 'The setting must be on or off.');
  }
  return { ...withDefaults(stored), cascadeDone: change.cascadeDone };
}
