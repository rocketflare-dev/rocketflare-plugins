---
version: unreleased
previous: 3.18.1
date: null
breaking: true
migrations: []
areas: [plugins, api, ui, tools]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

web-knowledge is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is
`packages/plugin-web-knowledge/` (`@rocketflare/plugin-web-knowledge`), and the routes, the
settings page, the CLI command and their tests are scaffold the app owns. 3.x stays the tree
plugin for kit 0.51 and 0.52.

- The engine names no route: the scaffold's `apps/web/src/plugins/web-knowledge/server.ts`
  attaches the settings router with `withRoutes`, and `ui.ts` attaches the settings tab with
  `withPages`. `api/mount.ts` and `ui/routes.ts` are gone.
- The engine's exports are `webKnowledgeEngine` (`./server`) and `webKnowledgeUiEngine` (`./ui`);
  the assemblies export `webKnowledgeServer` and `webKnowledgeUi` as before.
- `fetch_page` converts HTML and PDF with the platform's document converter
  (`toolCtx(ctx).platform.converter`) instead of reading the `AI` binding off `env`.
- The settings activity row is written with `recordActivityAs`, naming the request's actor.
- The table, its columns, the routes, the tool names and the query keys are unchanged: no
  migration.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- On kit 1.x, move from the tree to the package in two steps, as `pnpm plugin upgrade
  web-knowledge` prints them: keep the diffs it writes of any file you changed under
  `apps/web/src/plugins/web-knowledge/`, `pnpm plugin remove web-knowledge` (its table stays),
  then `pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@web-knowledge-v4.0.0 --subdir plugins/web-knowledge`.
- Carry any edit you made to the routes, the page or the CLI command into the same file in the
  new scaffold; an edit to the old `api/mount.ts` or `ui/routes.ts` goes into `server.ts` or
  `ui.ts`.
- Code of your own that imported `webKnowledgeServer` from the plugin's `index.ts` imports it
  from `apps/web/src/plugins/web-knowledge/server.ts`.

## Conflicts to expect

Only in scaffold files the app edited: the routes, the settings page, the CLI command, and the
two mounts, which become the assembly files.

## Verify

- `pnpm test api src/plugins/web-knowledge` and `pnpm test ui src/plugins/web-knowledge` pass.
- `pnpm plugin check` exits 0.
