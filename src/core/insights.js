// Pure helpers for workload and co-owner suggestions.
import { ROLES } from './model.js';

/** An active human account as far as Jira knows (not an app or a portal customer). */
export function isActivePerson(user) {
  return user?.accountType === 'atlassian' && user.active !== false;
}

/**
 * Service accounts are often ordinary Atlassian accounts, so accountType does not reveal
 * them; their name does: "config-fy26-bot", "deploy_bot", "renovate[bot]", "bot-release".
 * A separator is required, so people called "Abbott" or "Jan Bot" are kept.
 */
export function looksLikeBot(user) {
  const name = String(user?.displayName || '').trim();
  return /[-_.]bot$|\[bot\]$|^bot[-_.]/i.test(name) || TOOL_ACCOUNT.test(name);
}

/**
 * Integration accounts that Atlassian creates for its own products ("OneAtlassian Bitbucket",
 * "Statuspage for Jira", "Automation for Jira") can carry accountType "atlassian" too.
 * They are named after a product, which no person is. Jira adds a digit when a name is
 * taken twice ("OneAtlassian Bitbucket0", "Jira Automation 2"), so trailing digits are
 * allowed; other letters are not, so "Jiran" and "Loomis" stay people.
 */
const TOOL_ACCOUNT =
  /\b(atlassian|oneatlassian|jira|confluence|bitbucket|opsgenie|statuspage|trello|loom|compass|automation|integration|github|gitlab|slack)\d*\b/i;

/** Candidates for suggestions: real, active people only. */
export function isSuggestable(user) {
  return isActivePerson(user) && !looksLikeBot(user);
}

/**
 * Aggregate open CoOwn issues into per-person load.
 * issues: [{ key, summary, team }] where team is the stored CoOwn team.
 * "Load" = sum of remaining share (share * (100 - progress) / 100) across issues.
 */
export function aggregateWorkload(issues) {
  const people = new Map();
  const get = (id) => {
    if (!people.has(id)) {
      people.set(id, { accountId: id, issues: 0, responsibleFor: 0, reviewing: 0, remainingLoad: 0, progressSum: 0, workItems: 0, keys: [] });
    }
    return people.get(id);
  };
  for (const issue of issues) {
    for (const m of issue.team?.members || []) {
      const p = get(m.accountId);
      p.issues += 1;
      p.keys.push(issue.key);
      if (m.role === ROLES.REVIEWER) {
        if (!m.approved) p.reviewing += 1;
        continue;
      }
      if (m.role === ROLES.RESPONSIBLE) p.responsibleFor += 1;
      p.remainingLoad += ((m.share || 0) * (100 - (m.progress || 0))) / 100;
      p.progressSum += m.progress || 0;
      p.workItems += 1;
    }
  }
  return [...people.values()]
    .map(({ progressSum, workItems, ...p }) => ({
      ...p,
      remainingLoad: Math.round(p.remainingLoad),
      avgProgress: workItems ? Math.round(progressSum / workItems) : null,
    }))
    .sort((a, b) => b.remainingLoad - a.remainingLoad || b.issues - a.issues);
}

/**
 * Rank candidate co-owners.
 * candidates: accountIds allowed to view the issue (already permission-filtered).
 * history: [{ assignee, labels:[], components:[] }] recently resolved issues in the project.
 * load: Map/obj accountId -> remainingLoad (from aggregateWorkload).
 * target: { labels:[], components:[] } of the issue being staffed.
 * exclude: accountIds already on the team.
 */
export function rankCandidates({ candidates, history, load, target, exclude = [] }) {
  const skip = new Set(exclude);
  const tags = new Set([...(target.labels || []), ...(target.components || []).map((c) => `c:${c}`)]);
  const loadOf = (id) => (load instanceof Map ? load.get(id) : load?.[id]) || 0;
  const stats = new Map();
  for (const h of history) {
    if (!h.assignee || skip.has(h.assignee)) continue;
    const s = stats.get(h.assignee) || { done: 0, matches: 0, matchedTags: new Set() };
    s.done += 1;
    const hTags = [...(h.labels || []), ...(h.components || []).map((c) => `c:${c}`)];
    for (const t of hTags) {
      if (tags.has(t)) {
        s.matches += 1;
        s.matchedTags.add(t.replace(/^c:/, ''));
      }
    }
    stats.set(h.assignee, s);
  }
  return candidates
    .filter((id) => !skip.has(id))
    .map((id) => {
      const s = stats.get(id) || { done: 0, matches: 0, matchedTags: new Set() };
      const l = loadOf(id);
      // Experience on similar work counts most, general project experience a bit, open load counts against.
      const score = s.matches * 3 + Math.min(s.done, 10) - l / 25;
      const reasons = [];
      if (s.matchedTags.size) reasons.push(`worked on similar items (${[...s.matchedTags].slice(0, 3).join(', ')})`);
      if (s.done) reasons.push(`${s.done} item(s) resolved in this project in the last 90 days`);
      reasons.push(l ? `remaining CoOwn load: ${Math.round(l)} share-points` : 'no open CoOwn load');
      return { accountId: id, score: Math.round(score * 10) / 10, reasons };
    })
    .sort((a, b) => b.score - a.score);
}
