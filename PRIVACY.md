# CoOwn for Jira: Privacy Policy

Effective date: 21 December 2026

CoOwn for Jira ("CoOwn") is an Atlassian Forge app made by the CoOwn Team for Codegeist 2026. This policy explains what CoOwn stores and how it is used.

## What CoOwn stores

- **Co-owner teams:** the Atlassian account IDs of the people on a work item's team, their role (responsible, contributor, reviewer), their share of the work, their progress, their approval, and short progress notes they write.
- **Audit trail:** for each change to a team, who made it, when, what changed and for whom. Blocked attempts to add someone who cannot view the work item are recorded too.
- **Project settings:** whether child items are closed when their parent is done.
- **Mini note:** the text of the "Mini note" Jira field (at most 140 characters) for each work item where someone fills it in.
- **Technical data:** the id of the Mini note field and a search copy of each team (account IDs, counts, progress) on the work item, so Jira search (JQL) can find it.

CoOwn does not store names, email addresses, passwords or API tokens. Names are read from Jira when a page is shown and are not kept.

## Where it is stored

All data stays inside Atlassian's cloud:

- in Forge storage (Forge key-value store) of the app installation,
- in Jira itself: the Mini note field, an issue property used for search, and the comments CoOwn adds when it closes child items.

CoOwn runs on Atlassian Forge ("Runs on Atlassian"). It has no servers of its own, makes no calls outside Atlassian (no egress), and shares no data with third parties. It contains no analytics, advertising or tracking.

The CoOwn Coordinator agent runs inside Atlassian Rovo. It reads CoOwn data only through the app's own actions and only for the person asking.

## How the data is used

Only to provide CoOwn's features: showing and changing teams, progress and reviews, the completion lock, workload, suggestions, closing child items, the Tasks list and the Rovo agent. CoOwn acts with the permissions of the person using it. It does not show anyone work items they cannot view in Jira.

## Keeping and deleting data

Uninstalling CoOwn removes its access to your site. Data in Forge storage is deleted according to Atlassian's Forge data retention rules. Data that lives in Jira (the Mini note field values, comments, issue properties) stays in Jira and is managed by your Jira administrators.

## Contact

Open an issue in this repository: https://github.com/YusufTaha-Kurt/coown-for-jira/issues

## Changes

Changes to this policy are published in this repository with a new effective date.
