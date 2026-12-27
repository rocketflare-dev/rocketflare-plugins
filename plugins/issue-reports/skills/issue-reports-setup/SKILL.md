---
name: issue-reports-setup
description: Set up where the `issue-reports` plugin (Ideas & issues) logs reports on GitHub, either in one repository for the whole deployment or in a repository each organisation chooses through its own GitHub connection, and fix a report that cannot be logged. Use when someone asks to set up Ideas & issues or feedback, choose its repository, or sees "is not set up", "may not open issues", "not connected" or "no longer the repository your admin chose".
argument-hint: "[setup | troubleshoot <error>]"
---

# /issue-reports-setup: where reports are logged

- **Never print, log or ask them to paste a token in chat.** One that appears is replaced.
- Ask before you change `apps/web/.dev.vars`. The person sets every secret.

## 1. Choose who owns the repository

1. **The deployment**: one repository, for reports about this app from every organisation. It needs no other plugin.
2. **Each organisation**: its admin chooses a repository, and reports go there as the organisation. It needs the
   `github` plugin. An organisation that chooses none uses the deployment's, if there is one.

Both can be set. An organisation's own choice wins for that organisation, and is never replaced by the deployment's.

## 2. The deployment's repository

The person makes a fine-grained token on GitHub for that one repository, with **Issues: Read and write**, and sets it:

```bash
pnpm --filter "./apps/web" exec wrangler secret put ISSUE_REPORTS_GITHUB_REPO     # owner/name; again with --env staging
pnpm --filter "./apps/web" exec wrangler secret put ISSUE_REPORTS_GITHUB_TOKEN    # again with --env staging
```

Locally, both go in `apps/web/.dev.vars`.

## 3. An organisation's repository

1. `pnpm plugin check github`. Not installed: `pnpm plugin add github`, then its `github-setup` skill.
2. An admin connects **the organisation's** account in Settings → Integrations → GitHub. A person's own is never used.
   Its token, or the GitHub App, must include the repository, with **Issues: Read and write**.
3. The admin opens **Ideas & issues**, and under **Where reports go** enters `owner/name` and presses **Check and use**.

Sharing the account with everyone is not needed, and does not change where reports go.

## 4. When it does not work

| What it says | What to do |
|---|---|
| is not set up | Neither repository is set: step 2 or 3 |
| GitHub has no … that your organisation's account can reach | Check the name, then that the token or GitHub App includes that repository |
| may not open issues | Give the token or GitHub App **Issues: Read and write** |
| not connected, or has to be connected again | An admin connects it in Settings → Integrations → GitHub. Reports start again by themselves |
| no longer the repository your admin chose | The name belongs to another repository now: choose it again if that is right |
| The check did not finish | The job queue is not running, or GitHub is not answering: try again, then read the logs for `issue-reports` |
