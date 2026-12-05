# @rocketflare/plugin-connectors

Organisation-level connections to your customers' workplace tools: an admin connects the whole
organisation once, and the directory and members' calendars sync into your app.

This is not "Sign in with Microsoft": the kit already does that. A **connection** is a different
grant: an organisation admin consents once for everybody, and the app reads the directory and
calendars with app-only access on a schedule. The design (usage models, phases, security) is in the
kit's `docs/CONNECTORS.md`.

`connectors` is provider-neutral: it owns every table, route, cursor and schedule, and a provider
plugin supplies the vendor conversation. Today that is `m365` (Microsoft 365); Google Workspace is
next. **Install a provider too**: on its own, this plugin connects nothing.

## What it adds

| Area | What you get |
|---|---|
| UI | **Settings → Connections** (connect, consent, sync status, sync now, disconnect) and **My calendar** at `/calendar` |
| Sync | Directory people, groups and memberships, and the calendars of directory people who are members of your app (matched by email), via delta queries: hourly by the `17 * * * *` cron, or on demand. Cursors resume after every page and a lost cursor restarts a full pass |
| API | `/api/connectors` (providers, installations, sync, directory, events) and the public consent callback at `/api/hooks/connectors/<provider>/callback`, which trusts only a signed state |
| Data | `connectors_installations`, `connectors_connections`, `connectors_sync_cursors`, `connectors_directory_users`, `connectors_directory_groups`, `connectors_group_members`, `connectors_calendar_events`: all tenant-scoped with row-level security; disconnecting deletes everything synced |
| CLI | `rocketflare connectors status` and `rocketflare connectors sync [--provider] [--resource]` |
| Agent skill | `connectors`: explains connections, drives the operator's app registration end to end, helps an organisation bring its own app, verifies a connection and troubleshoots errors |
| Feature flag | `connectors` (on by default) |
| Provider entry | `@rocketflare/plugin-connectors/server`: the `ConnectorProvider` contract a provider plugin implements (below) |

## Install

Needs a Rocketflare 1.x kit (a package plugin on `@rocketflare/kit-sdk`; 3.x is the tree plugin
for kit 0.48 to 0.52), at least one provider plugin (`m365`), and `OAUTH_ENCRYPTION_KEY` set in the
app: tokens and bring-your-own secrets are sealed with it. `connectors` first, then the provider:

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@connectors-v4.0.0 --subdir plugins/connectors --apply
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@m365-v4.0.0 --subdir plugins/m365 --apply
pnpm install
pnpm db:generate --name plugin-connectors-4.0.0   # read the SQL: seven CREATE TABLEs
pnpm db:migrate
```

Drop `--apply` to read each plan first. The install declares the `17 * * * *` cron;
`pnpm provision cloudflare <env>` writes it into both tomls. Release notes: `docs/upgrades/` beside
this package.

## First run

1. Ask your coding agent to **set up Microsoft 365 connections**: the `connectors` skill registers
   the app, sets `M365_CLIENT_ID` / `M365_CLIENT_SECRET` without ever printing the secret, and
   checks your redirect URI.
2. As an organisation admin, open **Settings → Connections** and press **Connect Microsoft 365**.
   A Microsoft Global Administrator (or Privileged Role Administrator) consents.
3. The directory syncs first; calendars follow for people who are members of your app.
   `rocketflare connectors status` shows every cursor; **My calendar** shows your events.

## Who sees what

- **Platform operator** (global admin): the deployment-setup panel with the app-registration steps.
- **Organisation owner/admin** (`manage Connector`): connect, consent, sync, disconnect, and every
  synced calendar in their organisation. On a deployment with no operator app, they are told to
  ask the operator or to bring their own app.
- **Support** (`read Connector`): that a connection exists and how it is doing, never a calendar.
- **Member**: their own calendar, and connection status only.
- Tokens and secrets are sealed at rest and never returned by the API.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`.

Imported by: the app's plugin barrels (`packages/shared/src/plugins/index.ts` imports
`./contracts`, `apps/web/src/plugins/schema.ts` imports `./schema`; `server.ts` and `ui.ts` import
the scaffold's assembly files), its scaffold (below), and every **provider plugin**, through
`./server` only (`m365` today).

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: job, cron, grants, no route; and the provider entry), `public.ts`, `testing.ts`, and `providers.ts` (the provider contract and the registry) |
| `src/contracts/` | the config shape, the `connectors.sync` job, flag `connectors`, subject `Connector`, the route schemas, `CONNECTOR_EXTENSION_KEYS` and the untyped `connectorExtensions`, `connectorsShared` |
| `src/schema/` | `installations` (admin act, sealed BYO secret) → `connections` (organisation `'*'`, one per mailbox; sealed token cache) → `sync_cursors` (opaque cursor, generation, DB claim); `directory_users/groups`, `group_members`; `calendar_events` (owner-visible). Everything cascades from the installation |
| `src/services/` | `sync.ts` the engine, `apply.ts` the idempotent upserts, `reconcile.ts` directory ↔ members, `tokens.ts` the sealed token cache, `events.ts` calendar visibility, `connections.ts` and `consent-callback.ts` what the routes call, `consent.ts` the signed state, `scheduled.ts` the hourly cron |
| `src/jobs/` | `connectors.sync`, one cursor per job |
| `src/ui/` | the engine's UI half: query keys, the hooks the pages call (`ui/public.ts`) |
| `skills/connectors/` | the `connectors` skill; provider detail in `providers/<id>.md` (a new provider adds its file there) |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`api`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (`connectorsEngine`, no routes), which
  the server assembly imports; and the **provider entry**: `ConnectorProvider` and every type it is
  handed or returns, the errors that steer the engine (`CursorExpiredError`, `RetryLaterError`,
  `ConnectorAuthError`, `ConsentError`), `connectorExtensions` (typed) and `CONNECTOR_EXTENSION_KEYS`
- `./public`: `./src/public.ts`, what the scaffold's routes and their tests call
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks the pages use; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin` and its schemas
- `./schema`: `./src/schema/index.ts`, the seven tables
- `./testing`: `./src/testing.ts`, test support only: a fake provider (`fakeProvider`, `script`, `resetScript`, `event`, `empty`, `EXTERNAL_TENANT`) and `setConnectorProvidersForTests`

## How it works

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/connectors/server.ts`: the server assembly, `withRoutes(connectorsEngine, { mounts, publicMounts })`: `/api/connectors` behind the flag, the public `/api/hooks/connectors`
- `apps/web/src/plugins/connectors/ui.ts`: the UI assembly, `withPages(connectorsUiEngine, { routes, nav, settingsTabs })`
- `apps/web/src/plugins/connectors/ui/routes.ts`: the calendar route, its nav item (`CONNECTORS_CALENDAR_GUARD`) and the Connections tab, every page lazy
- `apps/web/src/plugins/connectors/api/routes.ts` · `api/hooks.ts`: thin routes and the thin public consent callback, each one `…As(ctx, …)` call through `./public`
- `apps/web/src/plugins/connectors/ui/pages/ConnectionsSettings.tsx` · `MyCalendarPage.tsx`
- `apps/web/src/plugins/connectors/tests/api/routes/connectors.test.ts` · `connectors-order.test.ts` · `tests/ui/routes/connections-settings.test.tsx`
- `apps/cli/src/plugins/connectors/index.ts`: `rocketflare connectors status | sync`

**Providers.** A provider plugin is a package that depends on this one
(`"@rocketflare/plugin-connectors": "workspace:*"`, `requires.plugins: ["connectors"]`), imports
the contract from `@rocketflare/plugin-connectors/server`, and contributes through its own
`ServerPlugin`:

```ts
import { connectorExtensions, type ConnectorProvider } from '@rocketflare/plugin-connectors/server'

export const m365Engine = {
  shared: m365Shared,
  extensions: connectorExtensions({ providers: [m365Provider] }),
} satisfies ServerPlugin<typeof m365Shared>
```

The registry (`connectorProviders(ctx)`, `connectorProvider(ctx, id)`) reads the contributions
from the CALLER'S context, `extensions(ctx, key)` over `ctx.units` (kit-sdk `./units`), never at
module scope; it narrows each with zod and throws, naming the contributing plugin, for one that is
unusable or contributed twice. It is memoised per unit list. A provider never touches the
database: it turns a cursor into a page of plain items, a callback query into an external tenant
id, credentials into a token, and `services/sync.ts` does everything else, identically for every
vendor.

**The sync.** load → claim → (full pass?) → page → apply → save the cursor after EVERY page →
final: sweep (full passes only) and reconcile → release, or enqueue the continuation. Throttling,
an expired cursor and a revoked consent are each answered differently (`services/sync.ts`'s
header); only an unexpected failure throws for the queue to retry.

## Where a new thing goes

- **A provider** is a provider plugin, not an edit here: implement `ConnectorProvider`, contribute
  it with `connectorExtensions` from `./server`, `requires.plugins: ["connectors"]`, and add its
  notes to `skills/connectors/providers/<id>.md`.
- **A resource** (mail, files) is an edit here: the resource list in the contracts, an `apply*`, a
  branch in the engine, a source on the contract.
- **A route**: a service in `src/services/connections.ts` that guards first, exported from
  `src/public.ts`; the handler goes in the scaffold's `api/routes.ts`.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file.
- Tables, job types, events and routes are namespaced with the plugin's id.
- **Only the signed state names a tenant on the public mount.** Parse it with zod after
  `verifyState`; every failure redirects to Settings with a code, never a stack. Right after,
  `memberCan(… 'manage', CONNECTOR_SUBJECT)` re-reads the admin's standing; on `false`, change
  nothing.
- **A provider proves the external organisation.** `completeConsent` answers `ConsentComplete` only
  on a vendor-authenticated token. One external organisation backs one workspace.
- **Calendar data is per person inside a tenant.** Every events query carries `tenant_id` AND the
  owner predicate unless the reader has `manage Connector` (`services/events.ts`, the one place).
- **Only members are calendared.** A directory person who never joined the app is a directory row
  and nothing more.
- **Save the cursor after every page**, and only a FULL pass may sweep.
- **A bearer token is only sent to the provider's own API host**: the provider's job, but check it
  in review.
- **Setup copy has two audiences.** `GET /providers` returns `operatorSteps` only to a global admin
  and `operatorConfigured` as a boolean, never a credential.

## Known gaps

- Microsoft 365 only; Google Workspace is designed but not built.
- Polling hourly (a faster cron keeps a Neon compute awake); webhooks (phase 2) are not built.
  **Sync now** or `rocketflare connectors sync` syncs at once.
- Directory and calendar only; mail and files (phase 3) and per-user delegated connections
  (phase 4: the columns exist, the flow does not) are not built.
- A bring-your-own Microsoft app must be registered multi-tenant: consent goes through
  `/organizations`.
- Directory rows are soft-deleted and never purged while the installation lives.
- Admins can read every synced calendar in their organisation; there is no per-person opt-out.
- The directory is matched to members by email; it does not create users or groups.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI; the
scaffold's tests run in the app's gate. They prove the engine against a fake vendor
(`./testing`), whether or not a provider plugin is installed. In an app the engine's run on
request: `TEST_SEALED_PACKAGES=plugin-connectors pnpm test`. `pnpm --filter
@rocketflare/plugin-connectors typecheck` compiles the package alone.
