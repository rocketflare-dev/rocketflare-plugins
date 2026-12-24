# @rocketflare/plugin-m365

Microsoft 365 for `connectors`: an organisation admin consents once, and your app syncs their Entra
ID directory and members' Outlook calendars, app-only.

This plugin is the vendor half of a connection, in two declarations. **`m365Integration`** is
Microsoft 365 as an integration of the kit (`kit:integrations`): the Graph and Entra hosts, Entra
admin consent, the app-only client-credentials grant, who owns the connection (the organisation) and
a health probe. The admin connects it in **Settings → Integrations**; the kit holds and refreshes the
credential. **`m365Provider`** is what `connectors` syncs through it: `users/delta` +
`groups/delta` (with `members@delta`) and per-mailbox `calendarView/delta`, called with the kit's
client. It has no tables, routes, pages or CLI of its own: everything you see belongs to the kit or
to `connectors`, which it requires.

## What it adds

| Area | What you get |
|---|---|
| Consent | Entra admin consent through `/organizations/v2.0/adminconsent`; then the admin signs in at that tenant once more, and the connection is bound only after Entra hands this app a token for it with the three roles and the `id_token` of that sign-in proves the tenant, the kit's nonce and a Global or Privileged Role Administrator. One organisation can back one workspace. |
| Tokens | None held here: the kit's client sends the client-credentials token, refreshes it and pins every call to `graph.microsoft.com` and `login.microsoftonline.com` |
| Health | **Test** in Settings → Integrations reads the organisation and checks the three permissions are still granted, and says in plain words what to do when they are not |
| Directory | `users/delta` and `groups/delta` with memberships |
| Calendars | `calendarView/delta` per member mailbox, over a rolling window from 30 days back to 90 days ahead |
| Change notifications | Graph subscriptions to `users` and `groups`, made when the connection is, renewed hourly by the kit and ended on disconnect. A change becomes `m365.user_changed` or `m365.group_changed` (ids only) and `connectors` syncs that collection at once; the hourly sync stays the fallback |
| Resilience | Honours `Retry-After` on 429/503/504, sends `x-ms-throttle-priority: low`, restarts a full pass on `410` / `syncStateNotFound`, and the kit marks the connection as needing a reconnect when consent is revoked or the secret expires |

## Install

Needs a Rocketflare kit of 1.15 or later (`kit:integrations`; 4.x is the release for 1.0 to 1.14) and
`connectors` 5.x, installed first. Then an app registered in Microsoft Entra ID as **multitenant**,
with the web redirect URI `<APP_URL>/api/integrations/callback` for each environment (an app registered for 4.x must add it) and three Microsoft Graph
**application** permissions: `User.Read.All`, `Group.Read.All`, `Calendars.Read`.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@m365-v5.0.0 --subdir plugins/m365 --apply
pnpm install
```

There are no tables, so there is no migration. Secrets `M365_CLIENT_ID` and `M365_CLIENT_SECRET`
are optional: without them, an organisation can still bring its own app from Settings →
Integrations. Release notes: `docs/upgrades/` beside this package.

## Set it up

**With your coding agent** (recommended): ask it to *set up Microsoft 365 connections*. The
`connectors` skill checks your config, drives the Azure CLI to register the app and add the
permissions, writes the client secret to `.dev.vars` or your deployed secrets without printing it,
and reminds you when the secret expires (24 months at most).

**By hand**, in the Entra admin center:

1. App registrations → New registration → *Accounts in any organizational directory (multitenant)*.
2. Authentication → add a **Web** redirect URI: `<APP_URL>/api/integrations/callback`
   (locally `http://localhost:3000/api/integrations/callback`).
3. API permissions → Microsoft Graph → **Application permissions** → `User.Read.All`,
   `Group.Read.All`, `Calendars.Read`.
4. (Only needed when the kit restores the sign-in step: Token configuration → Add groups claim →
   **Directory roles**, ID token.)
5. Certificates & secrets → New client secret; copy the value (shown once).
6. Set `M365_CLIENT_ID` and `M365_CLIENT_SECRET`: `apps/web/.dev.vars` locally,
   `pnpm provision secrets <env>` when deployed.
7. Before offering it to other organisations, complete **publisher verification** (Branding &
   properties): unverified multitenant apps show a warning at consent.

Then an admin of each customer organisation presses **Connect** on Microsoft 365 in Settings →
Integrations and a Global Administrator (or Privileged Role Administrator) consents.

## Troubleshooting

Consent and token errors arrive as `AADSTS` codes: for example 50011 (redirect URI mismatch),
65001 (consent not granted), 7000215 (wrong secret) and 7000222 (expired secret). The `connectors`
skill has the full table and the fix for each. To disconnect completely, press **Remove** in
Settings → Integrations **and** remove the app under Entra admin center → Enterprise applications.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk` (`./integrations`), `jose`, and `connectors`' provider
entry, `@rocketflare/plugin-connectors/server` (the contract, its errors and the typed
`connectorExtensions`), never anything else of that package.

Imported by: the app's plugin barrels (`packages/shared/src/plugins/index.ts` imports
`./contracts`, `apps/web/src/plugins/server.ts` imports `./server`). It has no scaffold.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | `server.ts` (the `ServerPlugin`: `integrations: [m365Integration]` and `extensions: connectorExtensions({ providers: [m365Provider] })`), `integration.ts` (`defineIntegration`: hosts, OAuth, `completeConsent`, `identify`, `health`), `provider.ts` (the directory and calendar sources, the Graph → item mappers), `notifications.ts` (the Graph change notifications: subscribe, renew, unsubscribe, the `validationToken` handshake, `clientState` verification, the delivery id and the events), `graph.ts` (`graphGet` over the kit's client, with Microsoft's failures mapped to the errors that steer `connectors`' engine; the `id_token` exchange and verification the consent's second step runs) |
| `src/contracts/` | `m365Shared`: the id and the two optional secrets |
| `tests/` | `config/provider.test.ts` (the provider with a fake client, the `id_token` proof), `api/m365-notifications.test.ts` (subscribe on connect, the handshake, `clientState` refused, a notification to an event and a request to sync, renew, rotation, unsubscribe on disconnect), `api/m365.test.ts` (the two-step consent hook and, over HTTP, the whole connect with what is bound and refused; `health` over the test kit's `fakeVendor`, and the connection managed in Settings → Integrations inside the host), `entra-fixture.ts` (a fake Entra) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the `ServerPlugin` the server barrel imports
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin`

## How it works

The kit owns the connection (`integrations`); `connectors` owns every sync route, table, job and
screen, and reads providers from the contributions of the installed units (`ctx.units`) when a
request, a job or the cron needs one. This package's `server.ts` declares `m365Integration` and
contributes `m365Provider` under `connectors`' key; the provider's `id` is the integration's, and
`connectors` hands it the kit's client for that connection. The failures map as follows: 429/503/504 → `RetryLaterError`;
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
- **The callback query proves nothing.** `completeConsent` asks for a second sign-in at the claimed
  tenant and returns `externalTenantId` only after the `id_token` is verified (signature against the
  tenant's keys, issuer, audience, expiry, the kit's nonce, `tid`, an administrator among `wids`) and
  Entra hands this app a token for that tenant (`exchange`) whose `tid` is the tenant and whose
  `roles` hold all three permissions. Until then the kit binds nothing.
- **A notification batch is ours only if EVERY item carries the endpoint's `clientState`.** One
  wrong item refuses the batch; events carry ids and the change type, never a name or an address.
  Graph sends no delivery id: ours is a hash of the batch's items plus the minute, so a retry is
  dropped and a later identical change is not (`graphDeliveryId`).
- **No token, no header of ours.** Call Graph only through the client the provider is handed.

## Known gaps

- Client secret only; certificate credentials (JWT client assertion, PS256) are a follow-up, and
  secrets expire after at most 24 months.
- Consent always goes through `/organizations`, so a bring-your-own app must be registered
  multi-tenant.
- The admin signs in a second time after consenting: the kit's consent has one continuation step, and
  m365 uses it to prove who came back (below), as 4.x did.
- No Exchange RBAC-for-Applications scoping helper yet (the way to limit `Calendars.Read` to a set
  of mailboxes).
- Change notifications cover users and groups only. Calendars have no tenant-wide subscription in
  Graph (one `users/{id}/events` per mailbox), so they sync hourly through `connectors`' cron. Graph
  must reach `<APP_URL>` over https: on a private address the connection works but is `degraded`
  and syncs hourly.

## Testing it

The tests are in `tests/<project>/` and run in the plugin repository's CI. In an app they run on
request: `TEST_KIT_PACKAGES=plugin-m365 pnpm test`. `pnpm --filter @rocketflare/plugin-m365
typecheck` compiles the package alone, `connectors` from source with it.
