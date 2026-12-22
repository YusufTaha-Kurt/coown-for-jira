# CoOwn for Jira

**Share a work item without losing accountability.**

Jira allows one assignee per work item ([JRACLOUD-61588](https://jira.atlassian.com/browse/JRACLOUD-61588), open since 2016). Real work is often shared: pair programming, a bug that needs backend + frontend, a launch task with a reviewer. Existing multi-assignee apps add a list of names, which brings back the classic objection: *"if everyone owns it, nobody owns it."*

CoOwn answers that objection:

| | What CoOwn does |
|---|---|
| **One accountable person** | Exactly one *Responsible* person, always in sync with the native Jira Assignee (both directions), so boards, filters and reports keep working. |
| **Clear shares** | *Contributors* each own a % of the work and report **their own** progress. Overall progress is weighted by share. |
| **Review built in** | *Reviewers* approve the result. |
| **Completion gate** | A workflow validator blocks *Done* until every contributor reached 100% and a reviewer approved. |
| **Permission-safe** | CoOwn refuses to add anyone who cannot view the work item (project permission *and* issue security level). Blocked attempts are logged. No notification leaks to people without access. |
| **Tamper-evident audit trail** | Every change is stored as a SHA-256 hash chain in Forge storage. The panel verifies the chain on every view and shows if history was altered. |
| **Workload view** | A project page shows remaining co-owned load per person, computed only from items the viewer can see. |
| **Cascade complete** | When a parent work item moves to a done status, its open sub-tasks and child items are closed too, and one comment lists what was closed and what was not, with the reason. Project or Jira admins can turn it off in the *Settings* tab. |
| **Admin force close** | When a project admin or Jira admin closes a parent, every child closes too, even if co-owners haven't finished. The admin can also close an unfinished item directly. Each forced close is written to that item's audit trail and named in the parent comment. Setting: *Project admins close everything* (on by default). |
| **Mini note** | A short note (max 140 characters) per work item, to remember what it is for. It is a Jira field, and the *Tasks* tab of the project page shows it behind a question-mark icon. CoOwn puts the field on company-managed projects' screens at install, when a project is created, or from a *Settings* button. |
| **Bulk status change** | In the *Tasks* tab, **Select** shows a checkbox per row. Pick up to 50 items, choose *In progress* or *Done* and apply. Each item moves as you, so Jira permissions and the CoOwn lock apply, and a result list shows what moved and why the rest did not. |
| **Completion log** | Every move into or out of a done status is logged, whoever or whatever made it: manual, bulk, with its parent, admin force close, or an app or automation. Each entry (who, when, from → to, how) joins the item's hash-chained audit trail and a per-project log. The *Log* tab of the project page lists the last 100, filtered to items the viewer can see. Nobody can edit or delete it. |
| **Rovo agent + MCP** | *CoOwn Coordinator* answers "who is on this and how far are they?", "how complete is this item / project?", "who closed ABC-12?", "who should I add?" and "who is overloaded?", and can add people (with the same permission checks). The read actions are also exposed through `rovo:mcp`. |
| **JQL** | `coownMember = currentUser() AND coownComplete = no`, `coownProgress < 50`, `coownReviewer = currentUser()` … |
| **Runs on Atlassian** | No remotes, no external egress. All data stays in Forge storage and Jira. |

## Architecture

```
Issue panel (UI Kit) ─┐                ┌─ Forge KVS: team:{issueId}  (source of truth)
Project page (UI Kit) ├─ resolvers ────┤              audit:{issueId}:{seq} (hash chain)
Rovo agent / MCP ─────┘   service.js   └─ Jira issue property "coown" (mirror for JQL only)
Workflow validator ───── reads KVS (users cannot edit it through the REST API)
Trigger avi:jira:assigned:issue ── keeps Responsible == Assignee
Trigger avi:jira:updated:issue ─── queue ── consumer: closes open descendants of a done parent
Install / project created ──────── queue ── consumer: puts Mini note on project screens
```

Security decisions:

- Calls on behalf of a person use `asUser()`, so Jira enforces their permissions. `asApp()` is used only for app-owned data (property mirror, notifications) and to check whether **another** person can view the item.
- Who may do what: *Edit work items* → change the team; *Assign work items* → change the responsible person; everyone reports only their own progress and approval; anyone may leave a team.
- The issue property is a search index only. Decisions (validator, panel) read Forge storage, which users cannot modify.
- Optimistic concurrency: stale edits are rejected instead of silently overwriting someone else's change.
- Cascade complete runs from an event, without a user session, so it acts as the app. Before that it checks that the person who closed the parent holds *Transition work items* on every child, and skips the others. Items that person cannot view are counted in the comment, never named.
- Cascade complete does not bypass workflow validators: a child whose co-owners have not finished stays open and is reported. The one exception is admin force close: for each child it writes a bypass record that lives for two minutes and is deleted right after the transition, and the CoOwn validator lets only that transition through. Whether someone is an admin is asked from Jira: `ADMINISTER_PROJECTS` or `ADMINISTER` on the project, or membership of a default admin group (`site-admins`, `jira-admins-…`, `administrators`). Only real people count: the app's own account, which closes the children and usually holds admin rights, never does. If Jira cannot answer, nothing is forced.
- Only project or Jira admins can change the project settings; the resolver checks this, not just the page.
- The validator fails open on internal errors so a storage hiccup never locks a workflow.

Limits of cascade complete: 3 levels deep, 200 items per parent. A child is skipped when it has no transition to a done status or when that transition needs a field filled in.

Jira does not add app fields to screens by itself, so CoOwn does it for company-managed projects: when it is installed or upgraded, when a project is created, and from the *Show Mini note on this project's screens* button in *Settings*. Jira requires *Administer Jira* for screen changes; the button runs as the admin who clicks it, the automatic runs as the app. It is idempotent and only adds the field. Team-managed projects: add it under *Project settings → Work types*.

## Modules

`jira:issuePanel`, `jira:projectPage`, `jira:customField`, `jira:entityProperty`, `jira:workflowValidator`, `trigger` ×4, `consumer` ×2, `action` ×6, `rovo:agent`, `rovo:mcp`.

## Develop

```bash
npm install
npm test            # 127 unit + service tests (fake Jira, fake storage)
npm run check       # tests + esbuild bundle check of backend and all UIs
forge register      # once, replaces the placeholder app id
forge deploy && forge install
```

Judges: see [docs/TESTING.md](docs/TESTING.md). See [docs/INSTALL.md](docs/INSTALL.md) for the full setup and the workflow validator configuration.

## For judges

- [Testing guide](docs/TESTING.md)
- [Privacy Policy](PRIVACY.md)
- [Terms of Use](TERMS.md)

## License

[MIT](LICENSE)
