// Workload and suggestions. Searches run as the calling user, so people only ever
// see work items they are allowed to see.
import { kvs } from '@forge/kvs';
import * as jira from './jira.js';
import { aggregateWorkload, isSuggestable, rankCandidates } from './core/insights.js';
import { teamProgress, memberIds } from './core/model.js';

export async function teamsFor(issues) {
  if (!issues.length) return [];
  const out = [];
  for (let i = 0; i < issues.length; i += 20) {
    const chunk = issues.slice(i, i + 20);
    const res = await kvs.batchGet(chunk.map((it) => ({ key: `team:${it.id}` })));
    const byKey = new Map((res.successfulKeys || []).map((r) => [r.key, r.value]));
    for (const it of chunk) {
      const team = byKey.get(`team:${it.id}`);
      if (team && team.members?.length) {
        out.push({ id: it.id, key: it.key, summary: it.fields?.summary || '', status: it.fields?.status?.name || '', team });
      }
    }
  }
  return out;
}

export async function projectWorkload(projectKey) {
  const jql = `project = ${jira.jqlString(projectKey)} AND coownCount > 0 AND statusCategory != Done ORDER BY updated DESC`;
  let issues = [];
  try {
    issues = await jira.searchIssues(jql, ['summary', 'status'], 100);
  } catch (e) {
    // Before CoOwn has written its first issue property, Jira doesn't know the JQL alias yet.
    if (!(e instanceof jira.JiraError && e.status === 400)) throw e;
  }
  const withTeams = await teamsFor(issues);
  const people = aggregateWorkload(withTeams);
  const names = await jira.displayNames(people.map((p) => p.accountId));
  return {
    projectKey,
    issueCount: withTeams.length,
    people: people.map((p) => ({ ...p, displayName: names[p.accountId] || p.accountId })),
    issues: withTeams.map((it) => ({
      key: it.key,
      summary: it.summary,
      status: it.status,
      progress: teamProgress(it.team),
      members: memberIds(it.team).length,
    })),
  };
}

export async function suggestCoOwners(issueKey, limit = 5) {
  const issue = await jira.getIssue(issueKey, 'summary,labels,components,project,assignee');
  const projectKey = issue.fields.project.key;
  const [assignable, history, workload, existing] = await Promise.all([
    jira.assignableUsers(issue.key),
    jira.searchIssues(
      // Kanban boards often close work without setting a resolution, so Done counts too.
      `project = ${jira.jqlString(projectKey)} AND (resolved >= -90d OR (statusCategory = Done AND updated >= -90d)) AND assignee is not EMPTY ORDER BY updated DESC`,
      ['assignee', 'labels', 'components'],
      100,
    ),
    projectWorkload(projectKey),
    kvs.get(`team:${issue.id}`),
  ]);
  // Only suggestions skip bots: people can still add one on purpose.
  const candidates = assignable.filter(isSuggestable);
  const load = new Map(workload.people.map((p) => [p.accountId, p.remainingLoad]));
  const ranked = rankCandidates({
    candidates: candidates.map((u) => u.accountId),
    history: history.map((h) => ({
      assignee: h.fields?.assignee?.accountId,
      labels: h.fields?.labels || [],
      components: (h.fields?.components || []).map((c) => c.name),
    })),
    load,
    target: { labels: issue.fields.labels || [], components: (issue.fields.components || []).map((c) => c.name) },
    // Never suggest people already on the team, nor the assignee (who becomes responsible on first change).
    exclude: [...(existing ? memberIds(existing) : []), issue.fields.assignee?.accountId].filter(Boolean),
  }).slice(0, limit);
  const names = Object.fromEntries(candidates.map((u) => [u.accountId, u.displayName]));
  return {
    issueKey: issue.key,
    summary: issue.fields.summary,
    suggestions: ranked.map((r) => ({ ...r, displayName: names[r.accountId] || r.accountId })),
  };
}
