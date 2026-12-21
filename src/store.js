// Forge-hosted storage. The team lives here (source of truth, not editable by users
// through the Jira REST API), and a copy is mirrored to an issue property for JQL.
import { kvs, WhereConditions } from '@forge/kvs';
import { emptyTeam } from './core/model.js';
import { withDefaults } from './core/settings.js';
import { makeEntry, verifyChain } from './core/audit.js';
import { pushIndex } from './core/donelog.js';

const teamKey = (issueId) => `team:${issueId}`;
const headKey = (issueId) => `audithead:${issueId}`;
const entryPrefix = (issueId) => `audit:${issueId}:`;
const entryKey = (issueId, seq) => `${entryPrefix(issueId)}${String(seq).padStart(8, '0')}`;

export async function loadTeam(issueId) {
  return (await kvs.get(teamKey(issueId))) || emptyTeam();
}

export async function saveTeam(issueId, team, expectedVersion) {
  const current = (await kvs.get(teamKey(issueId))) || emptyTeam();
  if (expectedVersion !== undefined && expectedVersion !== null && current.version !== expectedVersion) {
    const err = new Error('Someone else changed this team a moment ago. Refresh and try again.');
    err.code = 'CONFLICT';
    throw err;
  }
  const next = { ...team, version: current.version + 1, updatedAt: new Date().toISOString() };
  await kvs.set(teamKey(issueId), next);
  return next;
}

const settingsKey = (projectId) => `settings:${projectId}`;

export async function loadSettings(projectId) {
  return withDefaults(await kvs.get(settingsKey(projectId)));
}

export async function saveSettings(projectId, settings) {
  await kvs.set(settingsKey(projectId), settings);
  return settings;
}

const bypassKey = (issueId) => `bypass:${issueId}`;

export async function setBypass(issueId, record) {
  await kvs.set(bypassKey(issueId), record);
}

export async function loadBypass(issueId) {
  return (await kvs.get(bypassKey(issueId))) || null;
}

export async function clearBypass(issueId) {
  await kvs.delete(bypassKey(issueId));
}

const markKey = (issueId) => `donemark:${issueId}`;

export async function setDoneMark(issueId, mark) {
  await kvs.set(markKey(issueId), mark);
}

export async function loadDoneMark(issueId) {
  return (await kvs.get(markKey(issueId))) || null;
}

export async function clearDoneMark(issueId) {
  await kvs.delete(markKey(issueId));
}

const doneIndexKey = (projectId) => `donelog:${projectId}`;

export async function loadDoneIndex(projectId) {
  return (await kvs.get(doneIndexKey(projectId))) || [];
}

/** Add one entry to the project's rolling completion log. There is deliberately no delete or edit. */
export async function pushDoneIndex(projectId, entry) {
  await kvs.set(doneIndexKey(projectId), pushIndex(await loadDoneIndex(projectId), entry));
}

const FIELD_CACHE_KEY = 'config:miniNoteField';
const FIELD_CACHE_MS = 24 * 60 * 60 * 1000; // a reinstall can give the field a new id

export async function cachedFieldId(now = Date.now()) {
  const hit = await kvs.get(FIELD_CACHE_KEY);
  return hit?.id && now - hit.at < FIELD_CACHE_MS ? hit.id : null;
}

export async function cacheFieldId(id, now = Date.now()) {
  await kvs.set(FIELD_CACHE_KEY, { id, at: now });
}

export async function appendAudit(issueId, event) {
  const head = await kvs.get(headKey(issueId));
  const entry = makeEntry(head || null, { at: new Date().toISOString(), ...event });
  await kvs.set(entryKey(issueId, entry.seq), entry);
  await kvs.set(headKey(issueId), { seq: entry.seq, hash: entry.hash });
  return entry;
}

async function allEntries(issueId) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(entryPrefix(issueId))).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    out.push(...page.results.map((r) => r.value));
    cursor = page.nextCursor;
  } while (cursor);
  return out.sort((a, b) => a.seq - b.seq);
}

export async function readAudit(issueId, limit = 50) {
  const entries = await allEntries(issueId);
  const head = await kvs.get(headKey(issueId));
  const verification = verifyChain(entries, head || null);
  return { entries: entries.slice(-limit).reverse(), verification };
}
