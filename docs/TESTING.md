# Testing CoOwn for Jira

This guide takes about 15 minutes. You need a Jira Cloud site where you are a **site admin**.

## 1. Install

1. Open the installation link from the Devpost page.
2. Pick your site and approve the permissions. Only site admins can install apps.
3. Use a **company-managed** project for the full tour. Team-managed projects work too, but CoOwn cannot change their screens (see step 4).

CoOwn runs entirely on Atlassian (Forge). It has no remotes and no external egress: data stays in Forge storage and in Jira.

What the permissions are for:

| Scope | Used for |
|---|---|
| `read:jira-work`, `write:jira-work` | Reading work items, closing child items, comments, the JQL index |
| `read:jira-user` | Names, and checking who may view or transition a work item |
| `storage:app` | Teams, audit trail and settings in Forge storage |
| `manage:jira-configuration`, `manage:jira-project` | Only to put the Mini note field on project screens |

## 2. Share a work item

1. Open any work item.
2. Open **Apps → CoOwn team** (the panel may be collapsed).
3. Under **Add a co-owner**, pick a person, choose *Contributor* or *Reviewer*, and select **Add**.

Use the CoOwn panel, not Jira's Assignee field, to add people. The Assignee stays the single **Responsible** person: change it in either place and the other follows.

Things to try:

- **Team tab**: report your own progress with **Save my progress** or **Mark my part done**. You cannot change someone else's progress.
- **Split work tab**: give each person a share. Shares must add up to 100%.
- **Activity tab**: every change is listed, and "Audit trail verified" shows that the SHA-256 chain is intact.
- **Suggest co-owners**: proposes people who resolved similar work and have the least open CoOwn load.
- Add someone who cannot see the project: CoOwn refuses, and the attempt appears in Activity.

## 3. Completion lock

CoOwn blocks *Done* until every contributor reached 100% and, if there are reviewers, one approved. The lock is a workflow validator, so an admin adds it once per workflow:

1. **Project settings → Workflows** (team-managed: **Project settings → Board → Manage workflow**).
2. Edit the workflow and select the transition into *Done*.
3. Add a rule: **Validate details** (or **Validators → Add validator** in the old editor), then choose **CoOwn - all co-owners finished**.
4. Save and publish the workflow.

Then move a work item whose co-owners have not finished to *Done*. Jira refuses and names who is still working.

## 4. Mini note

A short note (at most 140 characters) of what a work item is for.

1. In a company-managed project open the CoOwn project page: project sidebar → **Apps → CoOwn**.
2. Open **Settings** and select **Show Mini note on this project's screens**. The message says how many screens changed. Running it again changes nothing.
3. Create a work item: **Mini note** is on the create screen. Open a work item: the field is there too, editable in place.
4. Type more than 140 characters: Jira refuses with "A mini note can have at most 140 characters."

CoOwn also does step 2 by itself, as the app, when it is installed and when a company-managed project is created. Jira only allows that if the app has the *Administer Jira* permission. If the field is still missing, use the button.

For a team-managed project, add the field under **Project settings → Work types**. Jira does not let apps change those screens.

## 5. Tasks tab

Project sidebar → **Apps → CoOwn → Tasks** lists the project's top-level work items with status and sub-task progress (done/total). Hover over the question-mark icon to read the mini note. Items without a note show "No mini note". **Load more** fetches the next 50.

### Bulk status change

1. Press **Select**. A checkbox appears on every row, and one in the header selects all.
2. Tick 3 to 5 items and choose **In progress** or **Done**. The status starts empty, and **Apply** stays disabled until you choose one. The button then reads **Apply: Done** or **Apply: In progress**.
3. A result list shows each item, for example `DEMO-4 → Done ✓` or `DEMO-2 ✗ CoOwn: …` with the lock message, and the table refreshes.

Each item moves as you, through its own workflow, so Jira permissions and the CoOwn completion lock still apply. At most 50 items at a time. Moving a parent to Done this way also closes its children (section 6).

### Completion log

1. Move any work item to *Done*, then back to *To Do*.
2. Open its CoOwn panel → **Activity**. Two lines appear, for example `alice completed (In Progress → Done) · manual` and `alice reopened (Done → To Do) · manual`. They are part of the verified hash chain.
3. Project sidebar → **Apps → CoOwn → Log** lists the last 100 entries of the project with time, work item, action, person, from → to and how. **Show** filters to Completed or Reopened.

Moves made in bulk, by the cascade, by an admin force close or by an app or automation rule are logged too, each with its own *How*. Only items you can view are listed. There is no way to edit or delete an entry.

## 6. Close child items with the parent

1. Take a work item with open sub-tasks (or an epic with open children).
2. Move it to *Done*.
3. Within a minute or two, the open sub-tasks and children close too, deepest first. One comment on the parent lists what was closed and what was not, with the reason.

Children stay open when:

- the person who closed the parent may not transition them,
- their own CoOwn team has not finished (the completion lock still applies),
- their transition needs a field filled in.

Admins can turn this off: **CoOwn → Settings → Close child items when their parent is done**.

### Admin force close

When a project admin or Jira admin moves the parent to *Done*, every child closes, including children whose co-owners have not finished. The admin can also move an unfinished item itself to *Done*.

1. As a project admin, give a sub-task a CoOwn team that is not finished.
2. Move its parent to *Done*.
3. All children close. The comment on the parent says *Closed by project admin … (admin force close)* and names the items that still had unfinished co-owner work, with the people.
4. The **Activity** tab of each forced child records *closed this item as a project admin before every co-owner finished*.

Children the admin cannot view, or without a transition to a done status, still stay open. Turn this off with **CoOwn → Settings → Project admins close everything**. Then admins get the normal cascade.

## 7. JQL

In the work item search, switch to JQL:

- `coownMember = currentUser()`: work you share
- `coownMember = currentUser() AND coownComplete = no`: shared work still open
- `coownReviewer = currentUser()`: work waiting for your review
- `coownProgress < 50`

The fields appear after CoOwn has saved its first team on the site.

## 8. Rovo agent

You need a site with Rovo enabled. Free Jira sites usually do not show Rovo chat. Forge demo sites made with `forge site provision` do.

Open Rovo chat, choose the agent **CoOwn Coordinator**, and ask for example:

- "What is MOBL-2 for, who owns it, and who could help?"
- "Add &lt;name&gt; as a reviewer on &lt;KEY&gt;"
- "Who has the most CoOwn workload right now?"
- "How complete is DEMO-1?" or "How complete is the DEMO project?"
- "Who closed DEMO-3?" or "What was closed in DEMO today?"

The agent uses the same permission checks as the panel. It will not add someone who cannot view the work item.

## 9. MCP tools

The five read actions are also published as MCP tools (`rovo:mcp`, server name **CoOwn**):

| Tool | Returns |
|---|---|
| `coown-get-team` | Team, shares, progress, review state and mini note of a work item |
| `coown-get-completion` | Completion percentage of a work item (child items done, CoOwn progress) or a project (top-level and all items done, average CoOwn progress) |
| `coown-get-done-log` | Who completed or reopened a work item, or the latest entries of a project, with from → to and how |
| `coown-get-workload` | Open co-owned load per person in a project |
| `coown-suggest` | Suggested co-owners with reasons |

They are available wherever your site exposes Forge MCP tools to Rovo.
