// Pure team model logic. No Forge imports here so it can be unit tested.

export const ROLES = Object.freeze({
  RESPONSIBLE: 'responsible',
  CONTRIBUTOR: 'contributor',
  REVIEWER: 'reviewer',
});

export const MAX_MEMBERS = 15;

export class TeamError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function emptyTeam() {
  return { version: 0, responsible: null, members: [], updatedAt: null };
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function toInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

export function findMember(team, accountId) {
  return team.members.find((m) => m.accountId === accountId) || null;
}

export function memberIds(team) {
  return team.members.map((m) => m.accountId);
}

/** Members who carry a share of the work (responsible + contributors). */
export function workers(team) {
  return team.members.filter((m) => m.role !== ROLES.REVIEWER);
}

export function reviewers(team) {
  return team.members.filter((m) => m.role === ROLES.REVIEWER);
}

/**
 * Overall progress 0..100, weighted by each worker's share.
 * Members with share 0 are ignored unless everyone has 0 (then equal weights).
 */
export function teamProgress(team) {
  const ws = workers(team);
  if (ws.length === 0) return 0;
  let total = ws.reduce((s, m) => s + (m.share || 0), 0);
  const weight = (m) => (total > 0 ? m.share || 0 : 1);
  if (total === 0) total = ws.length;
  const sum = ws.reduce((s, m) => s + weight(m) * (m.progress || 0), 0);
  return Math.round(sum / total);
}

/**
 * The completion gate used by the workflow validator.
 * Complete = every worker at 100% and, if reviewers exist, at least one approval.
 */
export function completionState(team) {
  const ws = workers(team);
  const rv = reviewers(team);
  const pending = ws.filter((m) => (m.progress || 0) < 100);
  const approved = rv.filter((m) => m.approved);
  const needsReview = rv.length > 0 && approved.length === 0;
  return {
    hasTeam: team.members.length > 0,
    complete: team.members.length === 0 || (pending.length === 0 && !needsReview),
    pending: pending.map((m) => m.accountId),
    needsReview,
    approvedBy: approved.map((m) => m.accountId),
  };
}

/** Spread 100% evenly across workers, giving the remainder to the first ones. */
export function equalShares(team) {
  const ws = workers(team);
  if (ws.length === 0) return team;
  const base = Math.floor(100 / ws.length);
  let rest = 100 - base * ws.length;
  const shares = new Map();
  for (const m of ws) {
    shares.set(m.accountId, base + (rest > 0 ? 1 : 0));
    if (rest > 0) rest -= 1;
  }
  return {
    ...team,
    members: team.members.map((m) =>
      shares.has(m.accountId) ? { ...m, share: shares.get(m.accountId) } : { ...m, share: 0 },
    ),
  };
}

function assertRole(role) {
  if (role !== ROLES.CONTRIBUTOR && role !== ROLES.REVIEWER) {
    throw new TeamError('BAD_ROLE', `Unknown role "${role}".`);
  }
}

export function addMember(team, accountId, role, now) {
  if (!accountId) throw new TeamError('BAD_INPUT', 'Pick a person to add.');
  assertRole(role);
  if (findMember(team, accountId)) {
    throw new TeamError('DUPLICATE', 'This person is already on the team.');
  }
  if (team.members.length >= MAX_MEMBERS) {
    throw new TeamError('TOO_MANY', `A work item can have at most ${MAX_MEMBERS} co-owners.`);
  }
  const member = { accountId, role, share: 0, progress: 0, approved: false, note: '', addedAt: now };
  return equalShares({ ...team, members: [...team.members, member] });
}

export function removeMember(team, accountId) {
  const m = findMember(team, accountId);
  if (!m) throw new TeamError('NOT_FOUND', 'This person is not on the team.');
  if (m.role === ROLES.RESPONSIBLE) {
    throw new TeamError('IS_RESPONSIBLE', 'Pick a new responsible person before removing this one.');
  }
  return equalShares({ ...team, members: team.members.filter((x) => x.accountId !== accountId) });
}

/**
 * Make accountId the single accountable person. The previous responsible person
 * stays on the team as a contributor so nobody silently drops off.
 */
export function setResponsible(team, accountId, now) {
  if (!accountId) {
    // Assignee was cleared in Jira: demote the current responsible person.
    return {
      ...team,
      responsible: null,
      members: team.members.map((m) =>
        m.role === ROLES.RESPONSIBLE ? { ...m, role: ROLES.CONTRIBUTOR } : m,
      ),
    };
  }
  let members = team.members.map((m) =>
    m.role === ROLES.RESPONSIBLE ? { ...m, role: ROLES.CONTRIBUTOR } : m,
  );
  const existing = members.find((m) => m.accountId === accountId);
  if (existing) {
    members = members.map((m) =>
      m.accountId === accountId ? { ...m, role: ROLES.RESPONSIBLE, approved: false } : m,
    );
  } else {
    if (members.length >= MAX_MEMBERS) {
      throw new TeamError('TOO_MANY', `A work item can have at most ${MAX_MEMBERS} co-owners.`);
    }
    members = [
      { accountId, role: ROLES.RESPONSIBLE, share: 0, progress: 0, approved: false, note: '', addedAt: now },
      ...members,
    ];
  }
  // Responsible person is always listed first.
  members.sort((a, b) => (a.role === ROLES.RESPONSIBLE ? -1 : b.role === ROLES.RESPONSIBLE ? 1 : 0));
  const shouldRebalance = !existing || workers(team).length !== members.filter((m) => m.role !== ROLES.REVIEWER).length;
  const next = { ...team, responsible: accountId, members };
  return shouldRebalance ? equalShares(next) : next;
}

export function changeRole(team, accountId, role) {
  assertRole(role);
  const m = findMember(team, accountId);
  if (!m) throw new TeamError('NOT_FOUND', 'This person is not on the team.');
  if (m.role === ROLES.RESPONSIBLE) {
    throw new TeamError('IS_RESPONSIBLE', 'Change the responsible person first.');
  }
  if (m.role === role) return team;
  return equalShares({
    ...team,
    members: team.members.map((x) =>
      x.accountId === accountId ? { ...x, role, progress: role === ROLES.REVIEWER ? 0 : x.progress, approved: false } : x,
    ),
  });
}

/** shares: { accountId: percent }. Must cover every worker and sum to 100. */
export function setShares(team, shares) {
  const ws = workers(team);
  let sum = 0;
  const next = new Map();
  for (const m of ws) {
    const v = clamp(toInt(shares?.[m.accountId], NaN), 0, 100);
    if (!Number.isFinite(v)) throw new TeamError('BAD_SHARES', 'Every worker needs a share.');
    next.set(m.accountId, v);
    sum += v;
  }
  if (ws.length > 0 && sum !== 100) {
    throw new TeamError('BAD_SHARES', `Shares must add up to 100% (now ${sum}%).`);
  }
  return {
    ...team,
    members: team.members.map((m) => (next.has(m.accountId) ? { ...m, share: next.get(m.accountId) } : m)),
  };
}

export function setProgress(team, accountId, progress, note) {
  const m = findMember(team, accountId);
  if (!m) throw new TeamError('NOT_FOUND', 'This person is not on the team.');
  if (m.role === ROLES.REVIEWER) {
    throw new TeamError('IS_REVIEWER', 'Reviewers approve instead of reporting progress.');
  }
  const p = clamp(toInt(progress, m.progress), 0, 100);
  const cleanNote = typeof note === 'string' ? note.slice(0, 280) : m.note;
  return {
    ...team,
    members: team.members.map((x) => (x.accountId === accountId ? { ...x, progress: p, note: cleanNote } : x)),
  };
}

export function setApproval(team, accountId, approved) {
  const m = findMember(team, accountId);
  if (!m || m.role !== ROLES.REVIEWER) {
    throw new TeamError('NOT_REVIEWER', 'Only reviewers can approve.');
  }
  return {
    ...team,
    members: team.members.map((x) => (x.accountId === accountId ? { ...x, approved: !!approved } : x)),
  };
}

/** Data mirrored to the Jira issue property for JQL search (not trusted for decisions). */
export function toIssueProperty(team) {
  const state = completionState(team);
  return {
    members: memberIds(team),
    contributors: workers(team).filter((m) => m.role === ROLES.CONTRIBUTOR).map((m) => m.accountId),
    reviewers: reviewers(team).map((m) => m.accountId),
    responsible: team.responsible || '',
    memberCount: team.members.length,
    progress: teamProgress(team),
    complete: state.complete ? 'yes' : 'no',
  };
}
