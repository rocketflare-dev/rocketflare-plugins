---
version: unreleased
previous: 4.0.1
date: null
breaking: true
migrations:
  - "adds freeagent_books: one row per organisation with the connection its books were read through, the company, the environment, the sync claim and the last outcome"
  - "adds a nullable connection_id to freeagent_sync_state and the seven mirror tables, with the composite foreign key (tenant_id, connection_id) to the kit's integration_connections, ON DELETE CASCADE"
  - "a data fragment moves each connection, its sealed tokens and its environment to the kit's tables and empties freeagent_connections (dropped in the next major version)"
areas: [plugins, api, ui, cli, tools, data]
touches_surfaces: [settings]
requires_surfaces: []
manual: true
---

## What changed

FreeAgent is an integration of the kit. An admin connects it in **Settings → Integrations →
FreeAgent**, where the kit holds the sealed tokens, their refresh, health and removal, and where the
admin sets each of its seven tools to Always allow, Needs approval or Off. A 4.x organisation is moved
by a migration and does not connect again.

- **The redirect address is `<APP_URL>/api/integrations/callback`.** `/api/hooks/freeagent/callback`
  is gone.
- **Sandbox and production are two environments.** `FREEAGENT_ENVIRONMENT` picks where a new
  connection is made; a connection stays where it was made. The three config keys are unchanged.
- **The five tools that read ask for `read FreeAgent`**, which they did not. Members hold it, so
  nothing changes unless an app added a role with `unitGrantsAs: null`. A run nobody asked for (a
  schedule, an event) still reads.
- **The two tools that write are offered in chat too**, to whoever holds `manage FreeAgent`, and start
  on Needs approval. The question names the transaction or the supplier, the category and the amounts,
  and is refused for one that is not in this organisation's books.
- **Settings → FreeAgent is gone.** The last sync, its error and Sync now are on the FreeAgent page.
- **Disconnect keeps the copy of the books; Remove deletes it.** In 4.x disconnecting deleted it.
- **A reconnect to another company clears the first one's books.** 4.x meant to and did not: it compared
  the company's address, which is the same for every company. It compares FreeAgent's company id now.
- **Data:** `freeagent_books` holds the company's name and currency and how the last sync went.
  `freeagent_connections` is empty.

For a plugin or an app of your own that builds on this one:

- `freeagentClientFor(ctx, tenantId, deps?)` and the other services in `./server` keep their
  signatures, but **`ctx` needs the kit's `integrations`**. A job's, a cron task's, an event's, a
  tool's and an agent run's context have it. A route's has none: enqueue a job.
- Read the company's name and currency from `freeagentBooks`, not `freeagentConnections`. **Search your code for
  `freeagentConnections`**: imported from `./schema` it still compiles, and finds no rows.
- Gone from `./public`: `startConnectAs`, `disconnectAs`, `CONNECT_STATE_PURPOSE`, `freeagentHttp` and
  `freeagentConnections` (`./schema` still has the table). Gone from `./contracts`:
  `freeagentConnectResponseSchema`, and `configured` on the status, whose `status` may now also be
  `disconnected` or `turned_off`. Gone from `./ui/public`: `useCallbackToast`, `useConnectFreeAgent`,
  `useDisconnectFreeAgent`. Gone from `./testing`: `fakeFreeAgent` and `connectWith`; use `fakeVendor` and
  `connectAs` from `@testkit/integrations`.
- `FreeAgentError` no longer has the codes `not_configured` and `invalid_grant`.
- `deps.fetch` still replaces the network in a test; `deps.sleep` is accepted and ignored.

## How to apply

1. **Add `<APP_URL>/api/integrations/callback` to the redirect URIs of every FreeAgent app** at
   dev.freeagent.com, one per environment. A connected organisation keeps working without it; the next
   connect or reconnect does not.
2. `pnpm plugin upgrade freeagent --apply`, then delete
   `apps/web/src/plugins/freeagent/ui/pages/FreeAgentSettings.tsx`: the upgrade leaves a dropped scaffold
   file in place, and this one imports hooks that are gone, so the app does not typecheck with it.
3. `pnpm db:generate --name plugin-freeagent-5.0.0`. Read the SQL: it adds one table, the
   `connection_id` columns and their foreign keys, and drops nothing.
4. `pnpm db:generate --custom --name plugin-freeagent-integrations`, and paste
   `packages/plugin-freeagent/migrations/plugin-freeagent-on-integrations.sql` into the file.
5. `pnpm db:migrate`, which runs both in that order. Running the fragment again changes nothing.
6. Deploy the Worker with the migration. Between the two, a 4.x Worker finds no connection and skips
   the hourly sync; the next one catches up.
7. `OAUTH_ENCRYPTION_KEY` must be the one 4.x sealed with, or be kept as the kit's previous key.
8. Move what your own code calls (above), and any link to `/settings?tab=freeagent` to
   `/settings/integrations/freeagent`.

## Conflicts to expect

- Scaffold you edited: `api/routes.ts`, `server.ts`, `ui.ts`, `ui/pages/FreeAgentPage.tsx`, the CLI
  file and both route tests changed.
- A package you edited: the sync, the writes, the tools, the schema and the tests changed, so expect conflicts
  there. `upsertMirror` takes `{ tenantId, connectionId }`.
- A mirror table of your own needs a `connection_id` with its foreign key, as the plugin's have, and its own
  `UPDATE` in the fragment of step 4. Without them, Remove leaves its rows behind.

## Verify

1. `pnpm plugin check` passes.
2. Settings → Integrations → FreeAgent shows the company as connected, with nobody having signed in
   again, and **Test** says it is healthy.
3. `pnpm cli freeagent sync`, then `pnpm cli freeagent status`: the last sync moves, and the counts are
   not lower than before.
4. `select count(*) from freeagent_connections` answers 0.
