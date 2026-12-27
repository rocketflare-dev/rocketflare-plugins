---
name: github-setup
description: Set up the `github` plugin, so people can use GitHub issues, pull requests, repositories and Actions in this app. Creates the GitHub App with the person, sets GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or makes a fine-grained token, and fixes a failing connection. Use when someone asks to set up or connect GitHub, or sees a `redirect_uri` error, "Resource not accessible", a repository that is missing, or a connection that asks to be reconnected. Not for signing in to the app with GitHub, nor for this repository's own remote.
argument-hint: "[setup | token | troubleshoot <error>]"
---

# /github-setup: GitHub for this app

The person does the steps on GitHub and types the secrets. You say what to press, one step at a time, and check what can
be checked. GitHub renames labels: when one does not match, describe what to look for.

- **Never print, log or ask them to paste a client secret or a token in chat.** One that appears is replaced.
- Ask before you change `apps/web/.dev.vars`. Never use the machine's own `gh` sign-in for any of this.
- Creating the GitHub App is the operator's, once. Connecting an account is each person's own, under My connections.

## 1. Check the ground

```bash
pnpm plugin check github
grep -E '^(APP_URL|FEATURES_DISABLED|GITHUB_CLIENT_ID|GITHUB_CLIENT_SECRET|OAUTH_ENCRYPTION_KEY)=' apps/web/.dev.vars | sed -E 's/=.+/=<set>/'
```

`OAUTH_ENCRYPTION_KEY` must be set, and `FEATURES_DISABLED` must not name `integrations`.

## 2. Ask two things

1. **Which products?** Issues starts on. Suggest leaving the others off until somebody needs them.
2. **How will people connect?** Signing in needs a GitHub App (step 3). A fine-grained token needs nothing set up
   (step 4), and suits the organisation's own account or a first try. Both can be offered.

## 3. The GitHub App (the person)

1. On GitHub, as the account or organisation that will own it: Settings → Developer settings → GitHub Apps →
   **New GitHub App**. Give it a name people will recognise and the app's address as the homepage.
2. **Callback URL**: `<APP_URL>/api/integrations/callback`, one for each environment
   (`http://localhost:3000/api/integrations/callback` locally). It must match exactly.
3. Keep **Expire user authorization tokens** ticked. Leave **Request user authorization (OAuth) during installation** and
   **Enable Device Flow** off, and under Webhook untick **Active**.
4. **Permissions**, for the products chosen. **Read-only** is enough where people will only read. GitHub adds Metadata
   itself.

   | Product | Repository permissions, Read and write |
   |---|---|
   | Issues | Issues |
   | Pull requests | Pull requests; Contents, to merge; Commit statuses and Checks, Read-only, to see whether checks pass |
   | Repositories | Contents; Administration, only to create or fork repositories; Workflows, only to change files in `.github/workflows` |
   | Actions | Actions |

   For issue types and fields of a GitHub organisation, also Organization permissions → Issue Types and Issue Fields,
   Read-only.
5. **Where can this GitHub App be installed?** **Any account** if people will use repositories of accounts other than the
   owner's, else **Only on this account**.
6. Create it. On its page, copy the **Client ID** (not the App ID) and press **Generate a new client secret**. Keep the
   page open: GitHub shows the secret once. No private key is needed.
7. **Install App** → the account that owns the repositories → **Only select repositories**. Signing in alone reaches public
   repositories only. An organisation's owner may have to approve the installation, and each later change of
   permissions.

Locally, they type both into `apps/web/.dev.vars`, and you restart `pnpm dev`:

```
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
```

Deployed: `pnpm provision secrets <env>`, which they run. An organisation may use its own GitHub App instead: the same
steps, then Settings → Integrations → GitHub → Configuration.

## 4. A fine-grained token (the person)

1. On GitHub, as the account it will act as: Settings → Developer settings → Personal access tokens →
   **Fine-grained tokens** → **Generate new token**. A classic token reaches far more: do not use one.
2. **Resource owner**: whoever owns the repositories. An organisation may have to approve the token first.
3. **Repository access**: **Only select repositories**. For the organisation's account this matters most: whatever the
   token reaches, the app's code reaches, and everyone's agents while an admin shares the account.
4. **Permissions**: those of the table in step 3. A fine-grained token cannot read Checks.
5. Set an expiry, generate it, and paste it into the app's own form, never into chat.

## 5. Turn it on, then connect

1. An admin: Settings → Integrations → **AI tool connections** must not be Off. Then GitHub → Turn on, and the products.
2. Each person: My connections → GitHub → Connect, by signing in or with a token.
3. For the organisation's account, an admin connects it on GitHub's page in Settings. Leave **Share the organisation's
   account with everyone** off unless everyone may see what it can reach.
4. **Test connection**, then ask in chat "what issues are open in <owner>/<repository>?".

## When it fails

| They see | It is |
|---|---|
| Only a token is offered, no sign-in | a secret is missing, or the app was not restarted |
| GitHub says the `redirect_uri` is not associated with the application | the callback URL differs: scheme, host, port or a trailing slash |
| Connected and healthy, and the assistant has no GitHub tools | AI tool connections is Off, the product is off, or the tool is |
| A private repository is "not found" | the GitHub App is not installed on it, or the token does not include it, or the account cannot see it |
| "Resource not accessible" by integration or by personal access token | a permission of step 3 is missing. A changed GitHub App must be approved again by whoever installed it |
| "Reconnect needed" | GitHub ended the sign-in or the token expired: Reconnect |
| "no longer offers …" on the connection | GitHub removed or renamed a tool, or the token is a classic one: update the plugin, or use a fine-grained token |

**Done when** Test connection says Working and chat lists the issues of one of their repositories.
