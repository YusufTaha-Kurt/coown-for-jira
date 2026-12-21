// How complete is a work item or a project. Searches run as the calling user.
import * as jira from './jira.js';
import { issueCompletion, projectCompletion } from './core/completion.js';
import { teamProgress } from './core/model.js';
import { loadTeam } from './store.js';
import { teamsFor } from './insights-service.js';

const MAX_DEPTH = 3;
const MAX_ITEMS = 500;

export async function forIssue(issueKey) {
  const issue = await jira.getIssue(issueKey, 'summary,status');
  const all = [];
  let level = [issue.id];
  for (let depth = 0; depth < MAX_DEPTH && level.length && all.length < MAX_ITEMS; depth += 1) {
    const children = await jira.childrenAsUser(level, MAX_ITEMS - all.length);
    all.push(...children);
    level = children.map((c) => c.id);
  }
  const team = await loadTeam(issue.id);
  const result = issueCompletion({
    isDone: issue.fields.status?.statusCategory?.key === 'done',
    descendants: { total: all.length, done: all.filter((c) => c.done).length },
    teamProgress: team.members.length ? teamProgress(team) : null,
  });
  return {
    issueKey: issue.key,
    summary: issue.fields.summary,
    status: issue.fields.status?.name,
    ...result,
    ...(all.length >= MAX_ITEMS ? { note: `Only the first ${MAX_ITEMS} child items were counted.` } : {}),
  };
}

export async function forProject(projectKey) {
  const p = `project = ${jira.jqlString(projectKey)}`;
  const top = `${p} AND issuetype not in subTaskIssueTypes()`;
  const [topTotal, topDone, allTotal, allDone] = await Promise.all([
    jira.countIssues(top),
    jira.countIssues(`${top} AND statusCategory = Done`),
    jira.countIssues(p),
    jira.countIssues(`${p} AND statusCategory = Done`),
  ]);
  let withTeams = [];
  try {
    withTeams = await teamsFor(await jira.searchIssues(`${p} AND coownCount > 0`, ['summary', 'status'], 100));
  } catch (e) {
    // Before CoOwn has written its first issue property, Jira doesn't know the JQL alias yet.
    if (!(e instanceof jira.JiraError && e.status === 400)) throw e;
  }
  return {
    projectKey,
    ...projectCompletion({
      topLevel: { total: topTotal, done: topDone },
      all: { total: allTotal, done: allDone },
      teamProgresses: withTeams.map((it) => teamProgress(it.team)),
    }),
  };
}
