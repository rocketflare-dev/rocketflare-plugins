---
version: unreleased
previous: 3.18.0
date: null
breaking: true
migrations: []
areas: [plugins, api, ui, tools, jobs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

freeagent is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is
`packages/plugin-freeagent/` (`@rocketflare/plugin-freeagent`), and the authed routes, the two
pages, the CLI commands and their tests are scaffold the app owns. 3.x stays the tree plugin for
kit 0.48 to 0.52.

- The engine names no authed route: the scaffold's `apps/web/src/plugins/freeagent/server.ts`
  attaches `/api/freeagent` with `withRoutes`, and `ui.ts` attaches the page, its nav item and the
  Settings → FreeAgent tab with `withPages`. `api/mount.ts` and `ui/routes.ts` are gone.
- The public OAuth callback, `/api/hooks/freeagent/callback`, is now the ENGINE's own mount
  (`src/api/hooks.ts`), not scaffold: FreeAgent redirects to the path the engine registers, so an
  app cannot move it without breaking connecting. Its path and behaviour are unchanged.
- The scaffold reaches the engine through `@rocketflare/plugin-freeagent/public` (the old
  `entry.ts`). The service API other plugins call (behind the kill switch, the old `public.ts`) is
  `src/gated.ts`, re-exported by `@rocketflare/plugin-freeagent/server` as before.
- Test support is `@rocketflare/plugin-freeagent/testing`: the fake FreeAgent, its books,
  `FREEAGENT_TEST_VARS` and `connectWith(ctx, tenantId, userId)`. It imports no test kit.
- The sync reads its listeners from the job context's units (`extensions(ctx, key)`), so
  `freeagentSyncListeners(ctx)` takes the context.
- `toolCtx`, `memberCan` and `publicCtx` come from `@rocketflare/kit-sdk`; the connect and
  disconnect activity rows are written with `recordActivityAs`, naming the actor (the public actor
  on the callback, with the admin the signed state proved as `userId`).
- The engine's exports are `freeagentEngine` (`./server`) and `freeagentUiEngine` (`./ui`); the
  assemblies export `freeagentServer` and `freeagentUi` as before.
- The tables, their columns, the routes, the job, the cron, the tool names and the query keys are
  unchanged: no migration.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- On kit 1.x, move from the tree to the package in two steps: keep a diff of any file you changed
  under `apps/web/src/plugins/freeagent/`, `pnpm plugin remove freeagent` (its tables stay), then
  `pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@freeagent-v4.0.0 --subdir plugins/freeagent`.
- Carry any edit you made to the routes, the pages or the CLI commands into the same file in the
  new scaffold; an edit to the old `api/mount.ts` or `ui/routes.ts` goes into `server.ts` or
  `ui.ts`. An edit to the old `api/hooks.ts` has no scaffold home: the callback is the engine's.
- A plugin that built on freeagent imports `freeagentExtensions` from
  `@rocketflare/plugin-freeagent/contracts` and the service API and listener types from
  `@rocketflare/plugin-freeagent/server`, not `@rocketflare/shared/plugins/freeagent/index` and
  `@/plugins/freeagent`.

## Conflicts to expect

Only in scaffold files the app edited: the routes, the pages, the CLI commands, and the two
mounts, which become the assembly files.

## Verify

- `pnpm test api src/plugins/freeagent` passes, including `routes/freeagent-order.test.ts`.
- `pnpm plugin check` exits 0.
- `pnpm db:generate` prints "No schema changes".
