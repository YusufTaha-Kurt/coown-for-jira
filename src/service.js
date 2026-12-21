// Business operations. Every mutating call checks who is acting and what they may do.
import * as M from './core/model.js';
import * as jira from './jira.js';
import { loadTeam, saveTeam, appendAudit, readAudit } from './store.js';

export const PROPERTY_KEY = 'coown';

export class AccessError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Seed an empty team with the current Jira assignee as the responsible person. */
function seed(team, issue, now) {
  const assignee = issue?.fields?.assignee?.accountId;
  if (team.members.length === 0 && assignee) return M.setResponsible(team, assignee, now);
  return team;
}

export async function buildView(issueId, actorId, extra = {}) {
  const [team, perms] = await Promise.all([loadTeam(issueId), jira.myPermissions(issueId)]);
  if (!perms.canView) throw new AccessError('NO_ACCESS', 'You cannot view this work item.');
  const me = M.findMember(team, actorId);
  return {
    team,
    progress: M.teamProgress(team),
    completion: M.completionState(team),
    me: me ? { role: me.role } : null,
    perms,
    ...extra,
  };
}

async function persist(issueId, team, expectedVersion, actorId, action, target, details) {
  const saved = await saveTeam(issueId, team, expectedVersion);
  await Promise.all([
    jira.setIssueProperty(issueId, PROPERTY_KEY, M.toIssueProperty(saved)),
    appendAudit(issueId, { actor: actorId, action, target, details }),
  ]);
  return saved;
}

function requirePerm(perms, key, message) {
  if (!perms[key]) throw new AccessError('FORBIDDEN', message);
}

/**
 * Apply one change requested from the panel or the Rovo agent.
 * op: { type, accountId?, role?, shares?, progress?, note?, approved?, version? }
 */
export async function applyChange({ issueId, issueKey, actorId, op }) {
  const now = new Date().toISOString();
  const [stored, perms, issue] = await Promise.all([
    loadTeam(issueId),
    jira.myPermissions(issueId),
    jira.getIssue(issueId, 'summary,assignee'),
  ]);
  requirePerm(perms, 'canView', 'You cannot view this work item.');
  const key = issueKey || issue.key;
  let team = seed(stored, issue, now);
  const actor = M.findMember(team, actorId);
  const isResponsible = actor?.role === M.ROLES.RESPONSIBLE;
  let action = op.type;
  let target = op.accountId || null;
  let details = {};
  let notify = [];
  let afterSave = null;

  switch (op.type) {
    case 'add': {
      requirePerm(perms, 'canEdit', 'You need "Edit work items" permission to change the team.');
      const allowed = await jira.userCanViewIssue(key, op.accountId);
      if (!allowed) {
        // Record the blocked attempt: this is exactly the leak CoOwn prevents.
        await appendAudit(issueId, { actor: actorId, action: 'add_blocked', target: op.accountId, details: { reason: 'no_view_permission' } });
        throw new AccessError(
          'TARGET_NO_ACCESS',
          'This person cannot view this work item (project permission or security level), so CoOwn did not add them. Ask a project admin to grant access first.',
        );
      }
      team = M.addMember(team, op.accountId, op.role || M.ROLES.CONTRIBUTOR, now);
      details = { role: op.role || M.ROLES.CONTRIBUTOR };
      notify = [op.accountId];
      break;
    }
    case 'remove': {
      const self = op.accountId === actorId;
      if (!self) requirePerm(perms, 'canEdit', 'You need "Edit work items" permission to change the team.');
      team = M.removeMember(team, op.accountId);
      break;
    }
    case 'setResponsible': {
      requirePerm(perms, 'canAssign', 'You need "Assign work items" permission to change the responsible person.');
      const allowed = await jira.userCanViewIssue(key, op.accountId);
      if (!allowed) {
        await appendAudit(issueId, { actor: actorId, action: 'responsible_blocked', target: op.accountId, details: { reason: 'no_view_permission' } });
        throw new AccessError('TARGET_NO_ACCESS', 'This person cannot view this work item, so they cannot be responsible for it.');
      }
      details = { previous: team.responsible };
      // Saved first, then Jira's assignee is updated (Jira enforces "Assignable user").
      // Saving first means the assignee trigger sees both sides already in sync.
      afterSave = async (saved) => {
        try {
          await jira.setAssignee(issueId, op.accountId);
        } catch (e) {
          await persist(issueId, stored, saved.version, actorId, 'responsible_reverted', op.accountId, { reason: e.message.slice(0, 200) });
          throw new AccessError('ASSIGN_FAILED', 'Jira did not accept this person as assignee (are they assignable in this project?). Nothing was changed.');
        }
      };
      team = M.setResponsible(team, op.accountId, now);
      if (op.accountId !== actorId) notify = [op.accountId];
      break;
    }
    case 'changeRole': {
      requirePerm(perms, 'canEdit', 'You need "Edit work items" permission to change roles.');
      team = M.changeRole(team, op.accountId, op.role);
      details = { role: op.role };
      break;
    }
    case 'setShares': {
      if (!isResponsible) requirePerm(perms, 'canEdit', 'Only the responsible person or an editor can split the work.');
      team = M.setShares(team, op.shares);
      details = { shares: op.shares };
      target = null;
      break;
    }
    case 'setProgress': {
      // Accountability: you report your own progress, nobody else's.
      if (op.accountId && op.accountId !== actorId) {
        throw new AccessError('FORBIDDEN', 'You can only update your own progress.');
      }
      team = M.setProgress(team, actorId, op.progress, op.note);
      details = { progress: M.findMember(team, actorId).progress };
      target = actorId;
      break;
    }
    case 'setApproval': {
      if (op.accountId && op.accountId !== actorId) {
        throw new AccessError('FORBIDDEN', 'You can only give your own approval.');
      }
      team = M.setApproval(team, actorId, op.approved);
      details = { approved: !!op.approved };
      target = actorId;
      action = op.approved ? 'approve' : 'withdraw_approval';
      break;
    }
    default:
      throw new AccessError('BAD_INPUT', `Unknown change "${op.type}".`);
  }

  const saved = await persist(issueId, team, op.version ?? stored.version, actorId, action, target, details);
  if (afterSave) await afterSave(saved);

  if (notify.length) {
    const summary = issue?.fields?.summary || key;
    const role = M.findMember(saved, notify[0])?.role || 'contributor';
    try {
      await jira.notifyUsers(
        issueId,
        notify,
        `[CoOwn] You are now ${role} on ${key}`,
        `You were added as ${role} on ${key} "${summary}". Open the work item to see your share of the work.`,
      );
    } catch (e) {
      console.warn('CoOwn: notification failed', e.message);
    }
  }
  return buildView(issueId, actorId, { team: saved });
}

export async function auditFor(issueId) {
  const perms = await jira.myPermissions(issueId);
  if (!perms.canView) throw new AccessError('NO_ACCESS', 'You cannot view this work item.');
  return readAudit(issueId);
}

/** Called by the assignee trigger: keep CoOwn's responsible person in sync with Jira. */
export async function syncFromAssignee(issueId, assigneeId, actorId) {
  const team = await loadTeam(issueId);
  if (team.members.length === 0) return null; // CoOwn not used on this item
  if ((team.responsible || null) === (assigneeId || null)) return null; // already in sync (e.g. we set it)
  const next = M.setResponsible(team, assigneeId || null, new Date().toISOString());
  const saved = await saveTeam(issueId, next);
  await Promise.all([
    jira.setIssueProperty(issueId, PROPERTY_KEY, M.toIssueProperty(saved)),
    appendAudit(issueId, {
      actor: actorId || 'jira',
      action: 'responsible_synced',
      target: assigneeId || null,
      details: { previous: team.responsible, source: 'jira_assignee' },
    }),
  ]);
  return saved;
}
