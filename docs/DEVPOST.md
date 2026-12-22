# Devpost submission draft (English)

**Name:** CoOwn for Jira
**Tagline:** Share a Jira work item without losing accountability.
**Category:** Apps for Software Teams
**Bonus prize:** Best Agents (Rovo) — `rovo:agent` with 6 actions (the same read actions are also exposed via `rovo:mcp`). Only one bonus can be won; pick this one.

## Inspiration
Jira allows a single assignee. The request for multiple assignees (JRACLOUD-61588) has been open since 2016. Teams work around it with sub-tasks, watchers or custom user fields, and the community's main objection to multi-assignee apps is valid: if everyone owns a task, nobody does. We wanted multiple owners **and** clear accountability.

## What it does
- One **Responsible** person, always synced with the native Assignee, plus **Contributors** with a % share each and **Reviewers** who approve.
- Each person reports **their own** progress; overall progress is weighted by share.
- A **workflow validator** blocks Done until every contributor is at 100% and a reviewer approved.
- **Permission-safe assignment:** CoOwn refuses to add people who can't view the work item (project permission and issue security level), so nothing leaks through notifications. Blocked attempts are logged.
- **Tamper-evident audit trail:** a SHA-256 hash chain in Forge storage, verified every time the panel opens.
- **Workload page** per project, permission-aware.
- **JQL** fields: `coownMember`, `coownResponsible`, `coownReviewer`, `coownProgress`, `coownComplete`, `coownCount`.
- **Cascade complete:** when a parent moves to Done, its open sub-tasks and child items close too (deepest first, only those the person may transition, still respecting the completion lock), with one summary comment. Admins can switch it off.
- **Admin force close:** when a project admin or Jira admin closes the parent, every child closes, even with unfinished co-owners. The admin can also close an unfinished item directly. Each forced close is audited and named in the comment.
- **Mini note:** a 140-character note per work item that says what it is for, editable on the create screen and in place, and shown as a tooltip in the project's Tasks tab and in Rovo answers. CoOwn puts the field on company-managed project screens by itself.
- **Bulk status change:** select up to 50 work items in the Tasks tab and move them to In progress or Done in one go, as yourself, with a per-item result.
- **Completion log:** every move into or out of Done is logged with who, when, from → to and how (manual, bulk, cascade, admin force close, automation), in the tamper-evident audit chain and in a read-only *Log* tab.
- **CoOwn Coordinator** Rovo agent: team status, completion percentage of a work item or project, who closed what, co-owner suggestions (similar resolved work + current load), workload, and adding people with the same checks.

## How we built it
Forge with UI Kit: `jira:issuePanel`, `jira:projectPage`, `jira:customField`, `jira:entityProperty`, `jira:workflowValidator` (Forge function), `trigger` ×4 (assignee sync, cascade complete, app installed/upgraded, project created), `consumer` ×2 (Forge async events for long jobs), `action` ×6, `rovo:agent`, `rovo:mcp`. Forge KVS is the source of truth; an issue property mirrors searchable fields for JQL. `asUser()` for everything done on a person's behalf, `asApp()` only for app data and for checking another person's access. Runs on Atlassian: no remotes, no egress. 127 automated tests run against a fake Jira and fake storage.

## Challenges
- Keeping Responsible and Assignee in sync in both directions without loops (we save first, then update Jira, and ignore self-generated events).
- Issue properties are editable through the REST API, so the validator reads Forge storage instead.
- Making the completion gate strict without ever locking a workflow (the validator fails open on internal errors).
- Closing child items as the app without giving anyone more power: every child is checked against the permissions of the person who closed the parent, and workflow validators still apply.
- Events have no user session and a short time limit, so long jobs (cascade, screen setup) run from a Forge queue.

## Accomplishments
A multi-owner model that Jira admins can trust: one accountable person, verifiable history, no permission leaks.

## What we learned
Forge function validators, entity property indexing for JQL, Rovo actions and how to design permission checks for apps that act on behalf of users.

## What's next
Board card badges, Confluence status macro, Slack/Teams nudges for stalled shares, Marketplace listing.

## Testing instructions for judges
The full guide is in `docs/TESTING.md`. In short:
1. Open the installation link and install CoOwn on your Jira Cloud site (site admins only). Use a company-managed project.
2. Open any work item → **Apps → CoOwn team**. Add co-owners there, not in Jira's Assignee field.
3. Completion lock: Project settings → Workflows → transition into Done → add the rule *CoOwn - all co-owners finished*.
4. Project sidebar → **Apps → CoOwn**: **Tasks** (hover the question mark for the mini note), **Workload**, **Settings** (cascade toggle, *Show Mini note on this project's screens*).
5. Move a work item with open sub-tasks to Done: they close too and a comment lists the result.
6. JQL: `coownMember = currentUser() AND coownComplete = no`.
7. On a site with Rovo: Rovo chat → *CoOwn Coordinator* → "What is KEY-1 for, who owns it, and who could help?"
