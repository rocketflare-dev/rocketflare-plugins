---
name: freeagent
description: Set up, connect, verify and troubleshoot the `freeagent` plugin — registering a FreeAgent app at dev.freeagent.com (sandbox and production), the redirect URI, setting FREEAGENT_CLIENT_ID / FREEAGENT_CLIENT_SECRET / FREEAGENT_ENVIRONMENT locally and deployed, connecting an organisation's FreeAgent company, checking the sync, and decoding errors such as needs reconnecting, rate limited, invalid redirect URI or an empty mirror. Use when someone asks to connect FreeAgent, set up UK accounting/bookkeeping integration, sync bank transactions or invoices from FreeAgent, or asks why FreeAgent stopped syncing.
argument-hint: "[explain | register | secrets | connect | verify | troubleshoot]"
---

# /freeagent — FreeAgent, set up end to end

The `freeagent` plugin connects ONE FreeAgent company per organisation over OAuth, mirrors its
bank accounts, transactions, explanations, categories, contacts, bills and invoices into
`freeagent_*` tables every hour, gives agents read tools (and two approval-gated write
tools), and exports a service API other plugins (a receipts matcher) build on. Code rules: the
package's `README.md` (`packages/plugin-freeagent/README.md` in an app).

`$ARGUMENTS` picks the mode. With none: run **Status**, then ask which mode they need.

## Rules

- Anything at dev.freeagent.com or in FreeAgent itself is the user's to click. Give the exact path;
  never claim you did it.
- **Never** echo, log or paste a client secret, an access token, a refresh token or an approval
  code. Secrets go in through stdin (`wrangler secret put`) or `apps/web/.dev.vars`, never a toml,
  never a commit, never a chat transcript.
- Sandbox first. A sandbox app and a production app are separate registrations with separate
  credentials; tokens from one never work against the other.

## Status

1. `pnpm cli freeagent status` — environment, connection, company, last sync, last
   error, mirrored counts.
2. Deployed: `pnpm --filter @rocketflare/web exec wrangler tail` during a sync. Lines that matter:
   `freeagent.sync failed` (with a `code`), `freeagent.sync: an admin has to connect FreeAgent`,
   `freeagent.enqueueSyncs` (how many tenants the cron queued).

## Mode: explain

In this order: the deployment registers one FreeAgent app; an admin of each organisation turns
FreeAgent on in Settings → Integrations, clicks **Connect** and approves it in FreeAgent; FreeAgent
redirects to `{APP_URL}/api/integrations/callback`, where the kit stores the tokens sealed and the
plugin queues the first sync;
every hour (`18 * * * *`) the cron queues `freeagent.sync` per connected organisation; the sync is
incremental (`updated_since`), and the first one reaches back about 400 days for transactions;
agents read the mirror and may propose an explanation or a bill, which a person approves.

## Mode: register

1. Sign in at **https://dev.freeagent.com** → **My Apps** → **Create New App**.
2. Name it after the app (e.g. "GuideMode"). **OAuth redirect URIs**: add exactly
   `{APP_URL}/api/integrations/callback` for every origin that will connect — e.g.
   `http://localhost:3001/api/integrations/callback` for local dev (the Worker's port, not
   Vite's), `https://staging.example.com/api/integrations/callback`,
   `https://app.example.com/api/integrations/callback`. The match is exact: scheme, host, port
   and path.
3. Copy the **OAuth identifier** (client id) and **OAuth secret** (client secret). They are the
   same for sandbox and production API hosts only if FreeAgent says so — treat the sandbox
   registration as its own app.
4. **Sandbox**: create a sandbox company at **https://signup.sandbox.freeagent.com** (it is a
   separate FreeAgent login), and add some bank transactions there to have something to sync.
   Production: the real company's FreeAgent login approves the app at connect time.

## Mode: secrets

The plugin reads three keys (all declared as secrets so no toml edit is needed):

| Key | Value |
|---|---|
| `FREEAGENT_CLIENT_ID` | the OAuth identifier |
| `FREEAGENT_CLIENT_SECRET` | the OAuth secret |
| `FREEAGENT_ENVIRONMENT` | `sandbox` or `production` (unset = `sandbox`). Not sensitive: a host may instead put it under `[vars]` in BOTH tomls |

**Locally**: add to `apps/web/.dev.vars` (git-ignored) — the user types the values, or you write
the keys and they fill in the values:

```
FREEAGENT_CLIENT_ID=
FREEAGENT_CLIENT_SECRET=
FREEAGENT_ENVIRONMENT=sandbox
```

Also add the three keys with empty values to `apps/web/.dev.vars.example`. Restart `pnpm dev`.
`OAUTH_ENCRYPTION_KEY` must be set too (the kit's bootstrap writes it) — tokens are sealed with it.

**Deployed** (per environment, values from stdin so they never reach shell history):

```bash
pnpm --filter @rocketflare/web exec wrangler secret put FREEAGENT_CLIENT_ID          # paste, Enter
pnpm --filter @rocketflare/web exec wrangler secret put FREEAGENT_CLIENT_SECRET
printf production | pnpm --filter @rocketflare/web exec wrangler secret put FREEAGENT_ENVIRONMENT
# staging: add  --config wrangler.staging.toml  to each
```

Or `pnpm provision secrets <env>`, which reads them from the shell or `apps/web/.provision.env`.
The `18 * * * *` cron is written into both tomls by `pnpm provision cloudflare <env>`.

## Mode: connect

1. Signed in as an owner or admin: **Settings → Integrations → FreeAgent**, and turn it on. If it
   cannot be connected because no app is set up, do **secrets** first.
2. **Connect** → FreeAgent's sign-in → approve. FreeAgent sends the browser back to that page, which
   names the company; the first sync starts by itself.
3. The Tools tab holds each tool's Always allow, Needs approval or Off. The two that write start on
   Needs approval.
4. **Reconnect** to a different FreeAgent company, or to the other environment, replaces the copy of
   the books at the next sync, so two companies' books are never mixed.
5. **Disconnect** deletes the tokens and keeps the copy of the books; **Remove** deletes both.

## Mode: verify

1. `pnpm cli freeagent status` — `Connection: connected`, the company name, and within a minute or
   two a `Last sync` time and non-zero counts.
2. The **FreeAgent** page lists unexplained transactions and recent invoices.
3. `pnpm cli freeagent sync` queues another sync; the last-sync time moves.
4. In chat, ask "what's unexplained in FreeAgent this month?" — the agent should call
   `freeagent_search_transactions`.

## Mode: troubleshoot

| Symptom | Cause | Fix |
|---|---|---|
| FreeAgent shows "redirect_uri mismatch" / invalid redirect | the callback URL is not registered exactly | add `{APP_URL}/api/integrations/callback` (right scheme, host, port) in the app at dev.freeagent.com |
| FreeAgent sends the browser back with an error about the sign-in | the approval took too long, or the link was used twice | click Connect again |
| Signing in fails after approving | wrong secret, sandbox credentials against production (or vice versa) | check the three keys match ONE registration and environment |
| "Needs reconnecting" | FreeAgent refused the refresh token: the approval was revoked in FreeAgent, or the app's secret changed | an admin clicks Reconnect in Settings → Integrations |
| `Last error: FreeAgent is rate limiting us` | 120 requests/min or 3600/hour per user | nothing; the queue retries with backoff. A big first sync may take a few runs |
| Connected but no transactions | the first sync looks back ~400 days; older history is not mirrored, or the sandbox company is empty | add transactions in FreeAgent and Sync now |
| The FreeAgent page says the connection is to the other environment | `FREEAGENT_ENVIRONMENT` changed after connecting; the connection stays where it was made | Reconnect to switch |
| Write tools never offered | the person does not hold `manage FreeAgent`, or an admin turned the tools Off | by design; members get the read tools only |

Testing back-off by hand (sandbox only): FreeAgent lowers the limit to 5 requests a minute when a
request carries `X-RateLimit-Test: true`. The plugin never sends it; use curl against the sandbox
with a token if you need to see a 429.
