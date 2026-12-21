// Completion percentages for the Rovo agent: pure math.
export const pct = (done, total) => (total > 0 ? Math.round((done * 100) / total) : null);

/**
 * One work item.
 * descendants: { total, done } over children up to 3 levels deep.
 * teamProgress: weighted CoOwn progress 0..100, or null without a team.
 * Overall: the descendant ratio if there are descendants, else the CoOwn progress,
 * else 100 when the item is done, else 0.
 */
export function issueCompletion({ isDone, descendants, teamProgress }) {
  const ratio = pct(descendants.done, descendants.total);
  let overall;
  let basis;
  if (ratio !== null) [overall, basis] = [ratio, 'child items done'];
  else if (teamProgress !== null && teamProgress !== undefined) [overall, basis] = [teamProgress, 'CoOwn team progress'];
  else [overall, basis] = [isDone ? 100 : 0, 'status of the item'];
  return {
    overallPercent: overall,
    basis,
    childItems: { ...descendants, percent: ratio },
    coownProgressPercent: teamProgress ?? null,
  };
}

/**
 * A project.
 * topLevel / all: { total, done } counts; teamProgresses: CoOwn progress of items with a team.
 */
export function projectCompletion({ topLevel, all, teamProgresses = [] }) {
  const top = pct(topLevel.done, topLevel.total);
  const every = pct(all.done, all.total);
  const avg = teamProgresses.length ? Math.round(teamProgresses.reduce((s, p) => s + p, 0) / teamProgresses.length) : null;
  return {
    overallPercent: top ?? every ?? 0,
    basis: top !== null ? 'top-level work items done' : 'work items done',
    topLevelItems: { ...topLevel, percent: top },
    allWorkItems: { ...all, percent: every },
    coown: { itemsWithTeam: teamProgresses.length, averageProgressPercent: avg },
  };
}
