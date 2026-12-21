// Tamper-evident audit trail: every entry carries the SHA-256 of the previous one.
// Changing or deleting any stored entry breaks the chain, which verifyChain() detects.
import { createHash } from 'node:crypto';

export const GENESIS = '0'.repeat(64);

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

export function hashEntry(entry) {
  const { hash, ...rest } = entry;
  return createHash('sha256').update(canonical(rest)).digest('hex');
}

/**
 * Build the next entry.
 * @param {{seq:number, hash:string}|null} head the last entry's seq and hash
 */
export function makeEntry(head, { at, actor, action, target = null, details = {} }) {
  const entry = {
    seq: head ? head.seq + 1 : 1,
    at,
    actor,
    action,
    target,
    details,
    prev: head ? head.hash : GENESIS,
  };
  return { ...entry, hash: hashEntry(entry) };
}

/** Returns { ok, checked, brokenAt } for entries sorted by seq ascending. */
export function verifyChain(entries, expectedHead) {
  let prev = GENESIS;
  let expectedSeq = 1;
  for (const e of entries) {
    if (e.seq !== expectedSeq || e.prev !== prev || hashEntry(e) !== e.hash) {
      return { ok: false, checked: entries.length, brokenAt: e.seq ?? expectedSeq };
    }
    prev = e.hash;
    expectedSeq += 1;
  }
  if (expectedHead && (expectedHead.seq !== expectedSeq - 1 || expectedHead.hash !== prev)) {
    // Entries were deleted from the end (or head was altered).
    return { ok: false, checked: entries.length, brokenAt: expectedSeq };
  }
  return { ok: true, checked: entries.length, brokenAt: null };
}
