---
version: unreleased
previous: 3.17.0
date: null
breaking: true
migrations: []
areas: [plugins, api, ui, tools]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

connectors is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is
`packages/plugin-connectors/` (`@rocketflare/plugin-connectors`), and the routes, the consent
callback, the two pages, the CLI commands and their tests are scaffold the app owns. 3.x stays the
tree plugin for kit 0.48 to 0.52.

- The engine names no route or page: the scaffold's `apps/web/src/plugins/connectors/server.ts`
  attaches `/api/connectors` (behind the flag) and the public `/api/hooks/connectors` with
  `withRoutes`, and `ui.ts` attaches the calendar route, its nav item and the Connections tab with
  `withPages`. `api/mount.ts` is gone; `ui/routes.ts` stays, imported by `ui.ts`, which now exports
  `CONNECTORS_CALENDAR_GUARD`.
- The engine's exports are `connectorsEngine` (`./server`) and `connectorsUiEngine` (`./ui`); the
  assemblies export `connectorsServer` and `connectorsUi` as before.
- **The provider entry is `@rocketflare/plugin-connectors/server`**: `ConnectorProvider` and its
  types, the errors that steer the engine, and the typed `connectorExtensions`. A provider plugin
  depends on `@rocketflare/plugin-connectors` and imports from there, never from
  `@/plugins/connectors`.
- The provider registry reads the contributions from the caller's context (`extensions(ctx, key)`
  over `ctx.units`) instead of the app's unit list at module scope: `connectorProviders(ctx)` and
  `connectorProvider(ctx, id)` take a context.
- Test support moved to `@rocketflare/plugin-connectors/testing`: the fake provider and
  `setConnectorProvidersForTests` (which left `./public`).
- The activity rows are written with `recordActivityAs`, naming the request's actor (the consent
  callback's is the public one; the person is the signed state's, as before).
- The tables, their columns, the routes, the job, the cron and the query keys are unchanged: no
  migration.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- Upgrade the provider plugins with it: `m365` 4.0.0 imports this one by package name, and 3.x
  `m365` does not install beside connectors 4.0.0.
- On kit 1.x, move from the tree to the package in two steps: keep the diffs `pnpm plugin upgrade
  connectors` writes of any file you changed under `apps/web/src/plugins/connectors/`, `pnpm
  plugin remove m365` and `pnpm plugin remove connectors` (their tables stay), then `pnpm plugin add
  https://github.com/rocketflare-dev/rocketflare-plugins.git@connectors-v4.0.0 --subdir
  plugins/connectors` and the same for `m365`.
- Carry any edit you made to the routes, the pages or the CLI commands into the same file in the
  new scaffold; an edit to the old `api/mount.ts` goes into `server.ts`.
- Code of your own that imported from `@/plugins/connectors` imports the provider contract from
  `@rocketflare/plugin-connectors/server`, a service the routes call from `./public`, and
  `setConnectorProvidersForTests` from `./testing`; a call to `connectorProviders()` or
  `connectorProvider(id)` passes the context first.

## Conflicts to expect

Only in scaffold files the app edited: the routes, the consent callback, the pages, the CLI
commands, and the mount, which becomes the assembly files.

## Verify

- `pnpm test api src/plugins/connectors` and `pnpm test ui src/plugins/connectors` pass, and
  `TEST_KIT_PACKAGES=plugin-connectors pnpm test api packages/plugin-connectors` passes.
- `pnpm plugin check` exits 0.
- `pnpm db:generate` prints "No schema changes".
