---
version: unreleased
previous: 3.15.0
date: null
breaking: true
migrations: []
areas: [plugins, api, ui]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

global-search is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is
`packages/plugin-global-search/` (`@rocketflare/plugin-global-search`), and the route, the two
pages and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.51 and 0.52.

- The engine names no route or page: the scaffold's `apps/web/src/plugins/global-search/server.ts`
  attaches `/api/global-search` with `withRoutes`, and `ui.ts` attaches `/search/all` and
  Settings → Search with `withPages`. `api/mount.ts` and `ui/routes.ts` are gone.
- The engine's exports are `globalSearchEngine` (`./server`) and `globalSearchUiEngine` (`./ui`);
  the assemblies export `globalSearchServer` and `globalSearchUi` as before. The contracts that
  were `@rocketflare/shared/plugins/global-search` are `@rocketflare/plugin-global-search/contracts`.
- The provider registry reads the request context's units: `installedProviders(ctx)` (it was
  `installedProviders()`), memoised per unit list. Nothing reads it at module scope.
- The context a provider's `search` receives also carries `units`, `platform` and `actor`, so a
  provider can call kit-sdk helpers (`listAgents(ctx)`, `searchKnowledge(ctx, …)`). A provider
  written against the old shape still works: it is handed more, not less.
- The built-in providers use `listAgents(ctx)`, `allTables(ctx.db)` and `searchKnowledge` from
  `@rocketflare/kit-sdk`; the palette reads commands with `useUiExtensions` /
  `useUiExtensionSources`; the settings activity row is written with `recordActivityAs`, naming
  the request's actor.
- The table, its columns, the routes, the extension keys, the provider and command contracts and
  the query keys are unchanged: no migration.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- On kit 1.x, move from the tree to the package in two steps: keep a diff of any file you changed
  under `apps/web/src/plugins/global-search/`, `pnpm plugin remove global-search` (its table
  stays), then `pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@global-search-v4.0.0 --subdir plugins/global-search`.
- Carry any edit you made to the route or the pages into the same file in the new scaffold; an
  edit to the old `api/mount.ts` or `ui/routes.ts` goes into `server.ts` or `ui.ts`.
- Code of your own that called `installedProviders()` passes a context: `installedProviders(ctx)`.
- A unit of your own that registers a provider needs no change. One that imported
  `@rocketflare/shared/plugins/global-search` imports `@rocketflare/plugin-global-search/contracts`
  (and depends on the package), or keeps declaring an object of the same shape without importing.

## Conflicts to expect

Only in scaffold files the app edited: the route, the two pages, their tests, and the two mounts,
which become the assembly files.

## Verify

- `pnpm test api src/plugins/global-search` and `pnpm test ui src/plugins/global-search` pass.
- `pnpm plugin check` exits 0.
- `pnpm db:generate` reports no schema changes.
