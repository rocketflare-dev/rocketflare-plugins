---
version: unreleased
previous: 4.0.0
date: null
breaking: true
migrations:
  - "adds issue_reports_settings: one row per organisation that chose its own GitHub repository, with the check under way"
areas: [plugins, api, ui, data]
touches_surfaces: [feature-agents]
requires_surfaces: []
manual: false
---

## What changed

**An organisation can have its reports logged in its own GitHub repository, as the organisation.**
Where the `github` plugin is installed and an admin has connected the organisation's account, owners and
admins see **Where reports go** on the Ideas & issues page. They enter a repository, GitHub is asked
whether the account may open issues there, and it is used from then on. Without the `github` plugin, or
without a choice, reports go to `ISSUE_REPORTS_GITHUB_REPO` with `ISSUE_REPORTS_GITHUB_TOKEN` as before.

- **A chosen repository is never replaced by the deployment's.** While the organisation's connection is
  broken, its reports cannot be logged and the page says why. An admin goes back to the deployment's with
  a button.
- **Never as a person.** The organisation's account is used whoever reports or approves, and whether or not
  it is shared for agents.

For every app, with or without the `github` plugin:

- **The review names the repository** ("Log it in acme/app"). If reports go somewhere else by the time the
  person says yes, they are asked again.
- **GitHub refusing or not answering no longer fails the conversation.** The draft stays, with the reason,
  and can be tried again.
- **A report whose answer was lost is found, not logged twice.** Each issue and comment carries a second
  hidden marker, and the repository's recent issues are read once before one is opened.
- `ISSUE_REPORTS_GITHUB_REPO` refuses `.` and `..` as an owner or a name.

Needs kit 1.24. For code of your own that calls this plugin:

- `./public`: `getIssueReportsStatusAs` is now `issueReportsStatusAs`, and answers a promise. The new name
  is there so that a router still calling the old one fails to compile, not answers `{}`.
- The status response may carry `problem`.
- `manage IssueReports` is a new permission, held by owners and admins. A role you added has it when the
  role it is `like` does.

## How to apply

1. `pnpm plugin upgrade issue-reports --apply`, then `pnpm install`.
2. `pnpm db:generate --name plugin-issue-reports-5.0.0`. Read the SQL: it creates one table and drops
   nothing. Then `pnpm db:migrate`.
3. Run the migration before the Worker is deployed: the 5.0.0 Worker reads the table for every report.
4. Nothing to set. To let organisations choose their own repository, install the `github` plugin and follow
   the `issue-reports-setup` skill.

A conversation waiting for an answer continues, and what it already asked is not asked again.

## Conflicts to expect

- Scaffold you edited: `api/router.ts`, `ui/pages/ReportIssuePage.tsx` and
  `ui/pages/ReportConversationPage.tsx` changed. The two pages can stay as they are, but then nobody can
  choose a repository, and what to know before approving is shown inside the draft. The router must take the
  new name above.

## Verify

1. `pnpm plugin check issue-reports` passes.
2. Share a test report on Ideas & issues. The review names your repository, and logging it opens one issue.
3. With the `github` plugin and an organisation account connected: choose a repository under **Where reports
   go**, share a report, and see the issue there, opened by that account.
