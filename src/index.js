import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import * as service from './service.js';
import * as insights from './insights-service.js';
import * as jira from './jira.js';
import * as cascade from './cascade-service.js';
import * as tasks from './tasks-service.js';
import * as screens from './screens-service.js';
import * as bulk from './bulk-service.js';
import * as completion from './completion-service.js';
import * as donelog from './donelog-service.js';
import { describeResult } from './core/screens.js';
import { loadTeam, loadSettings, loadBypass, appendAudit } from './store.js';
import { bypassValid } from './core/bypass.js';
import { completionState, teamProgress, TeamError } from './core/model.js';
import { noteText } from './core/mininote.js';

// Turn known errors into a message the UI can show; hide unexpected internals.
function safe(fn) {
  return async (req) => {
    try {
      return { ok: true, data: await fn(req) };
    } catch (e) {
      if (e instanceof TeamError || e instanceof service.AccessError || e.code === 'CONFLICT') {
        return { ok: false, code: e.code, message: e.message };
      }
      console.error('CoOwn error', e);
      return { ok: false, code: 'ERROR', message: 'Something went wrong. Please try again.' };
    }
  };
}

const issueOf = (context) => context.extension.issue;

// ---------- Issue panel ----------
const panel = new Resolver();

panel.define(
  'getView',
  safe(async ({ context }) => {
    const issue = issueOf(context);
    const view = await service.buildView(issue.id, context.accountId);
    if (view.team.members.length === 0) {
      const current = await jira.getIssue(issue.id, 'assignee');
      view.assignee = current?.fields?.assignee?.accountId || null;
    }
    return view;
  }),
);

panel.define(
  'change',
  safe(async ({ payload, context }) => {
    const issue = issueOf(context);
    return service.applyChange({ issueId: issue.id, issueKey: issue.key, actorId: context.accountId, op: payload });
  }),
);

panel.define(
  'audit',
  safe(async ({ context }) => {
    const { entries, verification } = await service.auditFor(issueOf(context).id);
    const names = await jira.displayNames(entries.flatMap((e) => [e.actor, e.target]).filter((x) => x && x !== 'jira'));
    return { entries, verification, names };
  }),
);

panel.define(
  'suggest',
  safe(async ({ context }) => insights.suggestCoOwners(issueOf(context).key, 3)),
);

export const panelHandler = panel.getDefinitions();

// ---------- Project page: tasks, workload, settings ----------
const workload = new Resolver();
workload.define(
  'getWorkload',
  safe(async ({ context }) => insights.projectWorkload(context.extension.project.key)),
);
workload.define(
  'getTasks',
  safe(async ({ payload, context }) => tasks.projectTasks(context.extension.project.key, payload?.nextPageToken)),
);
workload.define(
  'bulkStatus',
  safe(async ({ payload, context }) =>
    bulk.bulkStatus(context.extension.project.key, payload?.keys, payload?.target, context.accountId),
  ),
);
workload.define(
  'getDoneLog',
  safe(async ({ payload, context }) => donelog.projectLog(context.extension.project.id, payload?.kind || 'all', 100)),
);
workload.define(
  'getSettings',
  safe(async ({ context }) => tasks.readSettings(context.extension.project.id)),
);
workload.define(
  'setSettings',
  safe(async ({ payload, context }) => tasks.changeSettings(context.extension.project.id, payload)),
);
workload.define(
  'placeMiniNote',
  safe(async ({ context }) => {
    // Same rule as the settings: project or Jira admins only. Jira itself then requires
    // "Administer Jira" for screen changes, because screens can be shared by projects.
    await tasks.requireSettingsAdmin(context.extension.project.id);
    const result = await screens.ensureMiniNoteOnScreens([String(context.extension.project.id)], { asUser: true });
    return { ...result, message: describeResult(result) };
  }),
);
export const workloadHandler = workload.getDefinitions();

// ---------- Workflow validator: block "Done" until every co-owner finished ----------
/** A project admin or Jira admin closing the item themselves, with admin force close on. */
async function adminOverride(issueId, accountId) {
  if (!accountId) return false;
  try {
    const issue = await jira.getIssueAsApp(issueId, 'project');
    const settings = await loadSettings(issue.fields.project.id);
    if (!settings.adminForceClose) return false;
    return (await jira.userIsProjectAdmin(issue.fields.project.key, accountId)) === true;
  } catch (e) {
    // Unlike a storage hiccup, a failed admin lookup must not open the gate.
    console.error('CoOwn validator: admin check failed', e.message);
    return false;
  }
}

export async function validateCompletion(args) {
  try {
    const team = await loadTeam(args.issue.id);
    const state = completionState(team);
    if (state.complete) return { result: true };
    // A cascade started by an admin force close is closing this child.
    if (bypassValid(await loadBypass(args.issue.id))) return { result: true };
    const actorId = args.user?.accountId;
    if (await adminOverride(args.issue.id, actorId)) {
      await appendAudit(args.issue.id, {
        actor: actorId,
        action: 'admin_force_close',
        details: { unfinished: state.pending, needsReview: state.needsReview },
      });
      // The move itself is logged by the trigger once it happens; this says how.
      await donelog.markAllowedMove(args.issue.id, 'admin_force', actorId);
      return { result: true };
    }
    const names = await jira.displayNames(state.pending);
    const parts = [];
    if (state.pending.length) parts.push(`still working: ${state.pending.map((id) => names[id]).join(', ')}`);
    if (state.needsReview) parts.push('waiting for a reviewer approval');
    return {
      result: false,
      errorMessage: `CoOwn: this work item is ${teamProgress(team)}% done (${parts.join('; ')}). Every co-owner must finish their part first.`,
    };
  } catch (e) {
    console.error('CoOwn validator error', e);
    // Fail open so a storage hiccup never locks a workflow; the audit trail still shows the state.
    return { result: true };
  }
}

// ---------- Trigger: Jira assignee changed -> keep the responsible person in sync ----------
export async function onAssigned(event) {
  const issueId = event?.issue?.id;
  if (!issueId) return;
  if (event.selfGenerated) return; // our own assignee update; already in sync
  const item = (event.changelog?.items || []).find((i) => i.fieldId === 'assignee' || i.field === 'assignee');
  const assigneeId = item ? item.to || null : event.issue.fields?.assignee?.accountId || null;
  await service.syncFromAssignee(issueId, assigneeId, event.atlassianId);
}

// ---------- Trigger: parent moved to a done status -> close its open descendants ----------
// Closing many items takes longer than a trigger may run, so the trigger only checks
// the event and hands the work to a queue consumer.
const cascadeQueue = new Queue({ key: 'coown-cascade' });

export async function onIssueUpdated(event) {
  // The completion log comes first and on its own: a failure there must not stop the cascade.
  try {
    await donelog.handleEvent(event);
  } catch (e) {
    console.error('CoOwn completion log failed', e.message);
  }
  const request = await cascade.acceptEvent(event);
  if (request) await cascadeQueue.push({ body: request });
}

export async function runCascade(event) {
  await cascade.cascadeDone(event.body);
}

// ---------- Mini note on screens: when the app is installed or upgraded, and for new projects ----------
// Many projects mean many calls, so this also runs from a queue.
const screensQueue = new Queue({ key: 'coown-screens' });
const MAX_ATTEMPTS = 3;

export async function onAppInstalled() {
  await screensQueue.push({ body: { scope: 'all', attempt: 1 } });
}

export async function onProjectCreated(event) {
  const projectId = event?.project?.id || event?.project?.key;
  if (projectId) await screensQueue.push({ body: { scope: 'project', projectId: String(projectId), attempt: 1 } });
}

export async function runPlaceMiniNote(event) {
  const body = event.body || {};
  const ids = body.scope === 'all' ? await screens.allCompanyManagedProjectIds() : [body.projectId];
  const result = await screens.ensureMiniNoteOnScreens(ids);
  // Right after install the field may not exist yet: try again a little later.
  if (result.status === 'no-field' && (body.attempt || 1) < MAX_ATTEMPTS) {
    await screensQueue.push({ body: { ...body, attempt: (body.attempt || 1) + 1 }, delayInSeconds: 60 });
  }
  console.log('CoOwn: Mini note screens', JSON.stringify({ scope: body.scope, status: result.status, added: result.added, already: result.already, errors: result.errors.length }));
  return result;
}

// ---------- Rovo agent actions ----------
function issueKeyFrom(payload) {
  const ctx = payload.context || {};
  return String(payload.issueKey || ctx.jira?.issueKey || ctx.issueKey || '').trim().toUpperCase();
}

function errorText(e) {
  if (e instanceof TeamError || e instanceof service.AccessError) return e.message;
  if (e instanceof jira.JiraError && (e.status === 404 || e.status === 403)) {
    return 'That work item does not exist or you cannot view it.';
  }
  console.error('CoOwn action error', e);
  return 'CoOwn could not complete this request.';
}

export async function getTeamAction(payload) {
  try {
    const key = issueKeyFrom(payload);
    if (!key) return 'Please tell me which work item (for example ABC-123).';
    const noteField = await tasks.miniNoteFieldId();
    // as user: fails if they cannot see it
    const issue = await jira.getIssue(key, ['summary', 'status', noteField].filter(Boolean).join(','));
    const view = await service.buildView(issue.id, null);
    const names = await jira.displayNames(view.team.members.map((m) => m.accountId));
    return {
      issueKey: issue.key,
      summary: issue.fields.summary,
      status: issue.fields.status?.name,
      miniNote: (noteField && noteText(issue.fields[noteField])) || undefined,
      overallProgress: view.progress,
      readyToClose: view.completion.complete,
      waitingForReview: view.completion.needsReview,
      team: view.team.members.map((m) => ({
        name: names[m.accountId],
        role: m.role,
        sharePercent: m.role === 'reviewer' ? null : m.share,
        progressPercent: m.role === 'reviewer' ? null : m.progress,
        approved: m.role === 'reviewer' ? m.approved : undefined,
        note: m.note || undefined,
      })),
    };
  } catch (e) {
    return errorText(e);
  }
}

export async function getCompletionAction(payload) {
  try {
    const ctx = payload.context || {};
    const issueKey = String(payload.issueKey || '').trim().toUpperCase();
    const projectKey = String(payload.projectKey || '').trim().toUpperCase();
    if (issueKey) return await completion.forIssue(issueKey);
    if (projectKey) return await completion.forProject(projectKey);
    // Nothing named: the item open on screen, else its project.
    const here = issueKeyFrom(payload);
    if (here) return await completion.forIssue(here);
    const hereProject = String(ctx.jira?.projectKey || ctx.projectKey || '').trim().toUpperCase();
    if (hereProject) return await completion.forProject(hereProject);
    return 'Please tell me which work item (for example ABC-123) or project key to look at.';
  } catch (e) {
    return errorText(e);
  }
}

export async function getDoneLogAction(payload) {
  try {
    const ctx = payload.context || {};
    const issueKey = String(payload.issueKey || '').trim().toUpperCase() || (!payload.projectKey && issueKeyFrom(payload));
    if (issueKey) {
      const issue = await jira.getIssue(issueKey, 'summary,status'); // as user: fails if they cannot see it
      return { issueKey: issue.key, summary: issue.fields.summary, status: issue.fields.status?.name, ...(await donelog.issueLog(issue.id, 20)) };
    }
    const projectKey = String(payload.projectKey || ctx.jira?.projectKey || ctx.projectKey || '').trim().toUpperCase();
    if (!projectKey) return 'Please tell me which work item (for example ABC-123) or project key to look at.';
    const project = await jira.getProject(jira.userClient(), projectKey); // as user: fails if they cannot see it
    const { entries } = await donelog.projectLog(project.id, 'all', 30);
    return {
      projectKey,
      entries: entries.map((e) => ({ at: e.at, issueKey: e.key, summary: e.summary, kind: e.kind, by: e.actorName, from: e.from, to: e.to, method: e.method })),
    };
  } catch (e) {
    return errorText(e);
  }
}

export async function getWorkloadAction(payload) {
  try {
    const ctx = payload.context || {};
    const projectKey = String(payload.projectKey || ctx.jira?.projectKey || ctx.projectKey || '').trim().toUpperCase();
    if (!projectKey) return 'Please tell me which project key to look at.';
    const w = await insights.projectWorkload(projectKey);
    return {
      projectKey,
      openCoOwnedItems: w.issueCount,
      people: w.people.map((p) => ({
        name: p.displayName,
        coOwnedItems: p.issues,
        responsibleFor: p.responsibleFor,
        pendingReviews: p.reviewing,
        remainingLoad: p.remainingLoad,
        averageProgress: p.avgProgress,
      })),
    };
  } catch (e) {
    return errorText(e);
  }
}

export async function suggestAction(payload) {
  try {
    const key = issueKeyFrom(payload);
    if (!key) return 'Please tell me which work item (for example ABC-123).';
    const s = await insights.suggestCoOwners(key, 5);
    return {
      issueKey: s.issueKey,
      summary: s.summary,
      suggestions: s.suggestions.map((x) => ({ name: x.displayName, accountId: x.accountId, why: x.reasons })),
    };
  } catch (e) {
    return errorText(e);
  }
}

export async function addCoOwnerAction(payload, context) {
  try {
    const key = issueKeyFrom(payload);
    const who = (payload.person || '').trim();
    const role = (payload.role || 'contributor').toLowerCase();
    if (!key || !who) return 'I need a work item key and the person to add.';
    const actorId = context?.accountId || context?.principal?.accountId;
    if (!actorId) return 'I could not tell who is asking, so I did not change anything.';
    const issue = await jira.getIssue(key, 'summary');
    let accountId = who;
    if (!/^[0-9a-f:-]{10,}$/i.test(who)) {
      const matches = await jira.findUsers(who, 5);
      if (matches.length === 0) return `I could not find anyone called "${who}".`;
      if (matches.length > 1) {
        return { needsClarification: true, message: `Several people match "${who}". Which one?`, options: matches.map((u) => ({ name: u.displayName, accountId: u.accountId })) };
      }
      accountId = matches[0].accountId;
    }
    const view = await service.applyChange({ issueId: issue.id, issueKey: issue.key, actorId, op: { type: 'add', accountId, role } });
    return `Added to ${issue.key} as ${role}. The team now has ${view.team.members.length} people and is ${view.progress}% done.`;
  } catch (e) {
    return errorText(e);
  }
}
