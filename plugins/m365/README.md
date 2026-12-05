# @rocketflare/plugin-m365

Microsoft 365 for `connectors`: an organisation admin consents once, and your app syncs their Entra
ID directory and members' Outlook calendars, app-only.

This plugin is the vendor half of a connection: Entra admin consent, app-only client credentials,
`users/delta` + `groups/delta` (with `members@delta`) and per-mailbox `calendarView/delta`. It
contributes ONE thing, `m365Provider`, through `extensions`, and has no tables, routes, pages or CLI
of its own: everything you see belongs to `connectors`, which it requires.

## What it adds

| Area | What you get |
|---|---|
| Consent | Entra admin consent through `/organizations/v2.0/adminconsent`, then one OpenID Connect sign-in at that tenant: the connection goes active on a verified `id_token` naming the organisation and an administrator. One organisation can back one workspace |
| Tokens | Client-credentials tokens per organisation, cached sealed by `connectors` and re-minted before expiry; a bearer token is only ever sent to `graph.microsoft.com` |
| Directory | `users/delta` and `groups/delta` with memberships |
| Calendars | `calendarView/delta` per member mailbox, over a rolling window from 30 days back to 90 days ahead |
| Resilience | Honours `Retry-After` on 429/503/504, sends `x-ms-throttle-priority: low`, restarts a full pass on `410` / `syncStateNotFound`, and marks the installation in error when consent is revoked or the secret expires |

## Install

Needs a Rocketflare 1.x kit (a package plugin on `@rocketflare/kit-sdk`; 3.x is the tree plugin
for kit 0.48 to 0.52) and `connectors` 4.x, installed first. Then an app registered in Microsoft
Entra ID as **multitenant**, with the web redirect URI
`<APP_URL>/api/hooks/connectors/m365/callback` for each environment and three Microsoft Graph
**application** permissions: `User.Read.All`, `Group.Read.All`, `Calendars.Read`.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@m365-v4.0.0 --subdir plugins/m365 --apply
pnpm install
```

There are no tables, so there is no migration. Secrets `M365_CLIENT_ID` and `M365_CLIENT_SECRET`
are optional: without them, an organisation can still bring its own app from Settings →
Connections. Release notes: `docs/upgrades/` beside this package.

## Set it up

**With your coding agent** (recommended): ask it to *set up Microsoft 365 connections*. The
`connectors` skill checks your config, drives the Azure CLI to register the app and add the
permissions, writes the client secret to `.dev.vars` or your deployed secrets without printing it,
and reminds you when the secret expires (24 months at most).

**By hand**, in the Entra admin center:

1. App registrations → New registration → *Accounts in any organizational directory (multitenant)*.
2. Authentication → add a **Web** redirect URI: `<APP_URL>/api/hooks/connectors/m365/callback`
   (locally `http://localhost:3000/api/hooks/connectors/m365/callback`).
3. API permissions → Microsoft Graph → **Application permissions** → `User.Read.All`,
   `Group.Read.All`, `Calendars.Read`.
4. Token configuration → Add groups claim → **Directory roles** (ID token), so a consenting
   administrator can be recognised.
5. Certificates & secrets → New client secret; copy the value (shown once).
6. Set `M365_CLIENT_ID` and `M365_CLIENT_SECRET`: `apps/web/.dev.vars` locally,
   `pnpm provision secrets <env>` when deployed.
7. Before offering it to other organisations, complete **publisher verification** (Branding &
   properties): unverified multitenant apps show a warning at consent.

Then an admin of each customer organisation presses **Connect Microsoft 365** in Settings →
Connections and a Global Administrator (or Privileged Role Administrator) consents, then signs in
once more so the app can confirm the organisation.

## Troubleshooting

Consent and token errors arrive as `AADSTS` codes: for example 50011 (redirect URI mismatch),
65001 (consent not granted), 7000215 (wrong secret) and 7000222 (expired secret). The `connectors`
skill has the full table and the fix for each. To disconnect completely, press **Disconnect** in
Settings → Connections **and** remove the app under Entra admin center → Enterprise applications.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`, `jose`, and `connectors`' provider
entry, `@rocketflare/plugin-connectors/server` (the contract, its errors and the typed
`connectorExtensions`), never anything else of that package.

Imported by: the app's plugin barrels (`packages/shared/src/plugins/index.ts` imports
`./contracts`, `apps/web/src/plugins/server.ts` imports `./server`). It has no scaffold.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | `server.ts` (the `ServerPlugin`: `extensions: connectorExtensions({ providers: [m365Provider] })`), `provider.ts` (the provider: consent URL, `completeConsent`, `mintToken`, the directory and calendar sources, the Graph → item mappers), `graph.ts` (`graphGet` and `clientCredentialsToken`, with Microsoft's failures mapped to the errors that steer `connectors`' engine) |
| `src/contracts/` | `m365Shared`: the id and the two optional secrets |
| `tests/` | `config/provider.test.ts` (everything above with a fake `fetch`), `api/m365.test.ts` (offered by the registry inside the host; 503 without operator secrets; a consent URL whose state completes on the public callback), `entra-fixture.ts` (a fake Entra) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the `ServerPlugin` the server barrel imports
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin`

## How it works

`connectors` owns every route, table, job and screen, and reads providers from the contributions
of the installed units (`ctx.units`) when a request, a job or the cron needs one. This package's
`server.ts` contributes `m365Provider` under `connectors`' key; `connectors` narrows it with zod
and calls it. The failures map as follows: 429/503/504 → `RetryLaterError`;
410/`syncStateNotFound` → `CursorExpiredError`; a refused app (AADSTS700016, 7000215, 7000222,
7000229, 65001, 90002) or a directory 401/403 → `ConnectorAuthError`; a single mailbox's 403/404 →
an ordinary failure on that cursor.

## Where a new thing goes

- **A Graph call**: `src/graph.ts` builds the request (host pinned) and maps the failure; the
  provider in `src/provider.ts` turns the answer into `connectors`' items.
- **A new resource** (mail, files) starts in `connectors` (its contract and engine), then gets a
  source here.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import, `connectors`' provider
  entry, and itself: never an app file.
- **Only fields Graph sent become item fields.** Incremental delta rounds are partial; an absent
  key is "unchanged" (`has()` in `provider.ts`), never null.
- **A guest UPN (`#EXT#`) is not an email address**: matching on it finds nobody.
- **Calendar times are UTC**: every calendar request sends `Prefer: outlook.timezone="UTC"`.
- **Never send the app token anywhere but `graph.microsoft.com`** (`graphUrl` refuses).
- **The callback query proves nothing.** `externalTenantId` comes only from `verifyConsentIdToken`:
  signature against that tenant's keys, issuer, audience, nonce, `tid`, and an admin role in `wids`.

## Known gaps

- Client secret only; certificate credentials (JWT client assertion, PS256) are a follow-up, and
  secrets expire after at most 24 months.
- Consent always goes through `/organizations`, so a bring-your-own app must be registered
  multi-tenant.
- The app registration must emit directory roles in the ID token (`groupMembershipClaims`);
  without them consent fails closed with `admin_consent_required`.
- No Exchange RBAC-for-Applications scoping helper yet (the way to limit `Calendars.Read` to a set
  of mailboxes).
- Change notifications (Graph subscriptions) are phase 2; this polls through `connectors`' cron.

## Testing it

The tests are in `tests/<project>/` and run in the plugin repository's CI. In an app they run on
request: `TEST_SEALED_PACKAGES=plugin-m365 pnpm test`. `pnpm --filter @rocketflare/plugin-m365
typecheck` compiles the package alone, `connectors` from source with it.
