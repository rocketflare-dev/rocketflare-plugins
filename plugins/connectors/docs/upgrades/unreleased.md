---
version: unreleased
previous: 4.0.0
date: null
breaking: true
migrations:
  - "adds integration_connection_id to the five sync tables, with the composite foreign key (tenant_id, integration_connection_id) to the kit's integration_connections, ON DELETE CASCADE, and new unique indexes on it"
  - "adds subject and directory_user_id to connectors_sync_cursors and connectors_calendar_events"
  - "makes installation_id and connection_id nullable on the sync tables (dropped, with connectors_installations and connectors_connections, in the next release)"
areas: [plugins, api, ui, tools, data]
touches_surfaces: [settings]
requires_surfaces: []
manual: true
---

## What changed

The connection moved to the kit. Connecting, consent, the sealed credentials, token refresh, health
and removal are `kit:integrations`: a provider plugin declares an integration (`m365` 5.0.0 does),
the admin connects it in **Settings → Integrations**, and connectors only syncs.

- **Gone:** Settings → Connections (`/settings/connections` redirects to the kit's tab), the public
  consent callback and `api/hooks.ts`, `POST /installations`, `GET /providers`,
  `DELETE /installations/:id`, the token cache (`services/tokens.ts`), the signed consent state and
  the operator and bring-your-own plumbing. `ConsentError`, `ConsentComplete`, the credential, mint
  and fetch types are no longer exported from `./server`.
- **Routes:** `GET /api/connectors/connections`, `POST /api/connectors/connections/:id/sync` (the id is the
  kit's connection id), `GET /api/connectors/directory/users?connectionId=`, `GET /events`.
- **The provider contract:** a `ConnectorProvider` has an `id` equal to its integration's id and no
  consent or token members; its directory and calendar sources are handed `ctx.client`, the kit's
  `IntegrationClient`, and call the vendor with it. The provider never holds a token.
- **Data:** the five sync tables point at the kit's connection with a composite foreign key and
  cascade, so removing the connection removes what was synced. A mailbox is no longer a connection
  row: it is the `subject` of its cursors and events. `connectors_installations` and
  `connectors_connections` stay, emptied, for this release.
- **`requestSync` (from `./server`) is how a provider's change notification starts a sync at once.**
  A provider that declared a webhook on its integration (`m365` 5.0.0 does, Graph change
  notifications) handles the integration's event and calls `requestSync(ctx, { connectionId,
  resource, mailbox? })`; it queues a `connectors.sync` job of ids only (`{ tenantId, connectionId,
  resource, mailbox? }`, a new variant of the job's payload) that advances that connection's cursor
  for the resource, for `calendar` the mailbox named by `mailbox`. It finds no cursor for a mailbox
  that is not synced and does nothing; it does nothing for an organisation with `connectors` off, or
  for a cursor another job holds. The hourly sync is unchanged and is the fallback for all of these.
- **A new `migrations/plugin-connectors-on-integrations.sql`** data fragment moves a 4.x
  organisation in place; see below. It is idempotent.
- **The cached token and any own-app secret** 4.x sealed (bound to nothing) open through the kit's
  vault, which seals them again bound to their new rows on first read; this plugin re-seals nothing.
  **No `grant` is stored**: the kit mints the next app-only token from the installation (its app, the
  integration's `clientCredentialsScope` and the tenant bound by the consent), so a moved connection
  works with no reconnect and this plugin writes no credential. A new connection's first sync is
  queued by the provider's `onConnected` (`startFirstSync`), not left to the hourly tick.
- `plugin.json` needs kit 1.15.2 or later. The foreign-key target comes from
  `@rocketflare/kit-sdk/schema-symbols`; the plugin no longer depends on the kit's integrations package.

## How to apply

1. Upgrade the provider with it: `m365` 5.0.0. `pnpm plugin upgrade connectors`, then `m365`.
2. `pnpm db:generate --name plugin-connectors-5.0.0`: read the SQL (it adds columns and the foreign
   keys; it drops nothing), then `pnpm db:migrate`.
3. `pnpm db:generate --custom --name plugin-connectors-integrations`, paste the contents of
   `packages/plugin-connectors/migrations/plugin-connectors-on-integrations.sql` into the file, and
   `pnpm db:migrate`. Run it once per database; running it again changes nothing.
4. **Every existing Entra app registration must add the redirect URI
   `<APP_URL>/api/integrations/callback`** (Authentication → Web, one per environment), the operator's
   app and any organisation's own. Remove the old `/api/hooks/connectors/m365/callback` once every
   organisation has moved. Existing connections do not use it: a connected organisation never sees the
   consent again, but the next consent or reconnect fails with `AADSTS50011` until it is added.
5. Turn on the `integrations` feature for the deployment (`FEATURES_ENABLED`) if it is not on.
6. Anything of your own that called the removed routes or services (the CLI, a page, a test) follows
   the table above. Run the app's tests: the scaffold's route tests are replaced.

## Conflicts to expect

- Scaffold files you edited: `api/routes.ts`, `ui/routes.ts`, `ui.ts`, `server.ts` and the CLI file
  changed; `api/hooks.ts`, `ui/pages/ConnectionsSettings.tsx` and the Connections UI test are removed.
- A provider plugin of your own on the 4.x contract must move to the new one (`ConnectorProvider`
  without the consent and token members, and an `integrations` declaration). `m365` 4.x does not
  install beside connectors 5.0.

## Verify

- `pnpm plugin check` passes.
- Settings → Integrations lists the organisation's Microsoft 365 connection as connected, and **Test**
  says it is healthy.
- `pnpm cli connectors status` shows the cursors resuming where they were (the `cursor` is
  unchanged), and **My calendar** still shows events after the next hourly tick.
- `connectors_installations` and `connectors_connections` are empty.
