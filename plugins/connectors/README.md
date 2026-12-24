# @rocketflare/plugin-connectors

Organisation-level connections to your customers' workplace tools: an admin connects the whole
organisation once, and the directory and members' calendars sync into your app.

This is not "Sign in with Microsoft": the kit already does that. A **connection** is a different
grant: an organisation admin consents once for everybody, and the app reads the directory and
calendars with app-only access on a schedule.

**5.0 moves the connection itself to the kit.** Connecting, consent, the sealed credentials, token
refresh, health and removal are `kit:integrations`: a provider plugin declares an integration
(`m365` does), the admin connects it in **Settings → Integrations**, and this plugin only SYNCS what
it reads through the kit's client: cursors, mirrors, the apply step, the job, the cron, My calendar
and the CLI. It holds no token, no consent and no secret of its own.

`connectors` is provider-neutral: it owns every sync table, route, cursor and schedule, and a
provider plugin supplies the vendor conversation. Today that is `m365` (Microsoft 365); Google
Workspace is next. **Install a provider too**: on its own, this plugin syncs nothing.

## What it adds

| Area | What you get |
|---|---|
| UI | **My calendar** at `/calendar`. The connection itself is the kit's **Settings → Integrations** (connect, test, reconnect, remove); `/settings/connections` redirects there |
| Sync | Directory people, groups and memberships, and the calendars of directory people who are members of your app (matched by email), via delta queries: hourly by the `17 * * * *` cron, on demand, or within seconds when the provider reports a change (`requestSync`). Cursors resume after every page and a lost cursor restarts a full pass |
| API | `/api/connectors`: `GET /connections` (state, counts, cursor progress), `POST /connections/:id/sync`, `GET /directory/users`, `GET /events`. No consent route: the vendor's redirect lands on the kit's `/api/integrations/callback` |
| Data | `connectors_sync_cursors`, `connectors_directory_users`, `connectors_directory_groups`, `connectors_group_members`, `connectors_calendar_events`: all tenant-scoped with row-level security, each pointing at the kit's connection by the composite foreign key `(tenant_id, integration_connection_id)` with `ON DELETE CASCADE`: removing the connection removes everything synced. `connectors_installations` and `connectors_connections` are the 4.x tables, emptied by the 5.0 data migration and dropped in the next release |
| CLI | `rocketflare connectors status` and `rocketflare connectors sync [--connection] [--resource]` |
| Agent skill | `connectors`: explains connections, drives the operator's app registration end to end, helps an organisation bring its own app, verifies a connection (in Settings → Integrations) and troubleshoots errors |
| Feature flag | `connectors` (on by default) |
| Provider entry | `@rocketflare/plugin-connectors/server`: the `ConnectorProvider` contract a provider plugin implements (below) |

## Install

Needs a Rocketflare kit of 1.15 or later (`kit:integrations`; 4.x is the release for 1.0 to 1.14), at
least one provider plugin (`m365`), and `OAUTH_ENCRYPTION_KEY` set in the app: the kit seals every
credential with it. `connectors` first, then the provider:

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@connectors-v5.0.0 --subdir plugins/connectors --apply
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@m365-v5.0.0 --subdir plugins/m365 --apply
pnpm install
pnpm db:generate --name plugin-connectors-5.0.0   # read the SQL: five CREATE TABLEs, the composite foreign keys
pnpm db:migrate
```

**Upgrading a 4.x app** (no one reconnects): `pnpm plugin upgrade`, then `pnpm db:generate --name
plugin-connectors-5.0.0` (adds columns, never drops one), `pnpm db:migrate`, and then the data
migration: `pnpm db:generate --custom --name plugin-connectors-integrations`, paste in
`packages/plugin-connectors/migrations/plugin-connectors-on-integrations.sql`, `pnpm db:migrate`.
The steps, and what to check, are in `docs/upgrades/5.0.0.md`.

**Existing Entra app registrations must add one redirect URI**, `<APP_URL>/api/integrations/callback`
for each environment (Authentication → Web). The kit's callback replaces the plugin's
`/api/hooks/connectors/m365/callback`; a connected organisation never meets it, but the next consent
or reconnect fails with `AADSTS50011` until it is registered.

Drop `--apply` to read each plan first. The install declares the `17 * * * *` cron;
`pnpm provision cloudflare <env>` writes it into both tomls. Release notes: `docs/upgrades/` beside
this package.

## First run

1. Ask your coding agent to **set up Microsoft 365 connections**: the `connectors` skill registers
   the app, sets `M365_CLIENT_ID` / `M365_CLIENT_SECRET` without ever printing the secret, and
   checks your redirect URI.
2. As an organisation admin, open **Settings → Integrations** and press **Connect** on Microsoft 365.
   A Microsoft Global Administrator (or Privileged Role Administrator) consents. The redirect URI
   of the Entra app is `<APP_URL>/api/integrations/callback`.
3. The directory syncs first; calendars follow for people who are members of your app.
   `rocketflare connectors status` shows every cursor; **My calendar** shows your events.

## Who sees what

- **Platform operator** (global admin): the deployment-setup panel with the app-registration steps.
- **Organisation owner/admin** (`manage Connector`): sync now, the synced directory, and every
  synced calendar in their organisation; connecting, testing and removing the connection is the
  kit's `manage Integration`. On a deployment with no operator app, they are told to
  ask the operator or to bring their own app.
- **Support** (`read Connector`): that a connection exists and how it is doing, never a calendar.
- **Member**: their own calendar, and connection status only.
- Tokens and secrets are the kit's: sealed to their row at rest, never returned by any API.

## Where it sits

Imports: `@rocketflare/kit-contracts` and `@rocketflare/kit-sdk` only. The kit's connection table, the target of the composite foreign keys, comes from `@rocketflare/kit-sdk/schema-symbols`.

Imported by: the app's plugin barrels (`packages/shared/src/plugins/index.ts` imports
`./contracts`, `apps/web/src/plugins/schema.ts` imports `./schema`; `server.ts` and `ui.ts` import
the scaffold's assembly files), its scaffold (below), and every **provider plugin**, through
`./server` only (`m365` today).

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: job, cron, grants, no route; and the provider entry), `public.ts`, `testing.ts`, and `providers.ts` (the provider contract and the registry) |
| `src/contracts/` | the config shape, the `connectors.sync` job, flag `connectors`, subject `Connector`, the route schemas, `CONNECTOR_EXTENSION_KEYS` and the untyped `connectorExtensions`, `connectorsShared` |
| `src/schema/` | `sync_cursors` (opaque cursor, generation, DB claim; `subject` is `'*'` for the organisation or a mailbox); `directory_users/groups`, `group_members`; `calendar_events` (owner-visible). Each carries `integration_connection_id` and cascades from the kit's connection. `legacy.ts` holds the 4.x installations and connections, kept one release for the data migration |
| `src/services/` | `sync.ts` the engine, `apply.ts` the idempotent upserts, `reconcile.ts` directory ↔ members, `kit.ts` the reads of the kit's connection, `cursors.ts` and `status.ts`, `events.ts` calendar visibility, `connections.ts` what the routes call, `scheduled.ts` the hourly cron, `start.ts` the first sync a new connection queues and `requestSync`, the sync a provider's change notification asks for |
| `migrations/` | the data fragment of the 5.0 move (`plugin-connectors-on-integrations.sql`); the host pastes it into a `--custom` migration. A plugin ships no DDL |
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
  `ConnectorAuthError`), `connectorExtensions` (typed) and `CONNECTOR_EXTENSION_KEYS`
- `./public`: `./src/public.ts`, what the scaffold's routes and their tests call
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks the pages use; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin` and its schemas
- `./schema`: `./src/schema/index.ts`, the sync tables (and the legacy two, for one release)
- `./testing`: `./src/testing.ts`, test support only: a fake provider and its integration (`fakeProvider`, `fakeIntegration`, `FAKE_HOSTS`, `FAKE_ROUTES`, `script`, `resetScript`, `event`, `empty`, `EXTERNAL_TENANT`) and `setConnectorProvidersForTests`; build the vendor with the test kit's `fakeVendor` and connect with its `connectAs`

## How it works

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/connectors/server.ts`: the server assembly, `withRoutes(connectorsEngine, { mounts })`: `/api/connectors` behind the flag
- `apps/web/src/plugins/connectors/ui.ts`: the UI assembly, `withPages(connectorsUiEngine, { routes, nav })`
- `apps/web/src/plugins/connectors/ui/routes.ts`: the calendar route, its nav item (`CONNECTORS_CALENDAR_GUARD`) and the redirect from the old Settings → Connections address, every page lazy
- `apps/web/src/plugins/connectors/api/routes.ts`: thin routes, each one `…As(ctx, …)` call through `./public`
- `apps/web/src/plugins/connectors/ui/pages/MyCalendarPage.tsx` · `ConnectionsRedirect.tsx`
- `apps/web/src/plugins/connectors/tests/api/routes/connectors.test.ts` · `connectors-order.test.ts` · `tests/ui/routes/connections-redirect.test.tsx`
- `apps/cli/src/plugins/connectors/index.ts`: `rocketflare connectors status | sync`

**Providers.** A provider plugin is a package that depends on this one
(`"@rocketflare/plugin-connectors": "workspace:*"`, `requires.plugins: ["connectors"]`), imports
the contract from `@rocketflare/plugin-connectors/server`, and contributes through its own
`ServerPlugin`:

```ts
import { connectorExtensions, type ConnectorProvider } from '@rocketflare/plugin-connectors/server'

export const m365Engine = {
  shared: m365Shared,
  integrations: [m365Integration],                       // the connection: the kit's
  extensions: connectorExtensions({ providers: [m365Provider] }),  // the sync: this plugin's
} satisfies ServerPlugin<typeof m365Shared>
```

The provider's `id` is the integration's `id`: that is how a connection in Settings → Integrations
finds its provider. Each call is handed `ctx.client`, the kit's `IntegrationClient` for the
organisation's connection (host-pinned, credentialed and refreshed by the kit); a provider never
holds a token or builds a header.

The registry (`connectorProviders(ctx)`, `connectorProvider(ctx, id)`) reads the contributions
from the CALLER'S context, `extensions(ctx, key)` over `ctx.units` (kit-sdk `./units`), never at
module scope; it narrows each with zod and throws, naming the contributing plugin, for one that is
unusable or contributed twice. It is memoised per unit list. A provider never touches the
database: it turns a cursor into a page of plain items through the kit's client, and
`services/sync.ts` does everything else, identically for every vendor.

**The sync.** load → claim → (full pass?) → page → apply → save the cursor after EVERY page →
final: sweep (full passes only) and reconcile → release, or enqueue the continuation. Throttling
(Graph's `Retry-After`, or the kit's `rate_limited`), an expired cursor and a connection that needs
reconnecting (the kit's `needs_reconnect`, `token_refused`) are each answered differently
(`services/sync.ts`'s header); only an unexpected failure throws for the queue to retry. The kit
decides whether a connection may sync by its `state`. A provider's `onConnected` queues the first
sync (`startFirstSync`: a `connectors.sync` job holding only the organisation and connection ids);
the job makes the cursors and queues each, so a new connection syncs at once. The hourly tick and
**Sync now** make any cursors still missing (a connection moved from 4.x).

## Syncing when a provider says something changed

`requestSync(ctx, { connectionId, resource, mailbox? })`, exported from `./server`, queues a
`connectors.sync` job of ids only for one connection's cursor. A provider's event handler calls it
(`m365`'s does for `m365.user_changed` and `m365.group_changed`). The job re-reads everything under
the organisation, skips an organisation with `connectors` off, finds the cursor by connection,
resource and mailbox (for `calendar`, the mailbox's external id) and runs the same engine the hourly
tick runs, so a delta query returns only what changed.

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
- **The connection is the kit's.** Never store, log or return a token, a secret or a consent here;
  read the kit's connection by tenant and id, and call the vendor only through `ctx.client`.
- **A provider proves the external organisation** in its integration's `completeConsent`, from a
  vendor-authenticated token. One external organisation backs one workspace (the kit enforces it).
- **Calendar data is per person inside a tenant.** Every events query carries `tenant_id` AND the
  owner predicate unless the reader has `manage Connector` (`services/events.ts`, the one place).
- **Only members are calendared.** A directory person who never joined the app is a directory row
  and nothing more.
- **Save the cursor after every page**, and only a FULL pass may sweep.
- **A bearer token is only sent to the provider's own API host**: the kit's client pins the hosts the
  integration declares.

## Known gaps

- Microsoft 365 only; Google Workspace is designed but not built.
- The hourly sync is the fallback, not the only trigger: a provider that has change notifications
  (`m365`: users and groups) calls `requestSync`. A notice that arrives while that cursor is mid-pass
  is skipped, and the hourly tick catches it. **Sync now** or `rocketflare connectors sync` syncs at once.
- Directory and calendar only; mail and files (phase 3) and per-user delegated connections
  (phase 4: the columns exist, the flow does not) are not built.
- A bring-your-own Microsoft app must be registered multi-tenant: consent goes through
  `/organizations`.
- Directory rows are soft-deleted and never purged while the connection lives.
- Admins can read every synced calendar in their organisation; there is no per-person opt-out.
- The directory is matched to members by email; it does not create users or groups.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI; the
scaffold's tests run in the app's gate. They prove the engine against a fake vendor
(`./testing`, with the test kit's `fakeVendor` and `connectAs`), whether or not a provider plugin
is installed; `tests/api/migration.test.ts` runs the 4.x → 5.0 data fragment on seeded rows and
then a sync, with no reconnect. In an app the engine's run on
request: `TEST_KIT_PACKAGES=plugin-connectors pnpm test`. `pnpm --filter
@rocketflare/plugin-connectors typecheck` compiles the package alone.
