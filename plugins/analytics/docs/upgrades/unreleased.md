---
version: unreleased
previous: 3.18.0
date: null
breaking: true
migrations: []
areas: [api, ui, cli, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

analytics is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is
`packages/plugin-analytics/` (`@rocketflare/plugin-analytics`), and the dashboard routes, the
three pages, the example dashboard templates, the CLI commands, the assemblies and their tests are
scaffold the app owns. 3.x stays the tree plugin for kit 0.50 to 0.52.

- `/cubejs-api` stays the engine's: drizzle-cube's protocol router is mounted by the package's
  `ServerPlugin` and named in `apiPrefixes`, because it is the query surface the cube tools answer
  as and the one `tests/api/cube-isolation.test.ts` proves tenant-scoped. The scaffold's
  `apps/web/src/plugins/analytics/server.ts` attaches only `/api/analytics` with `withRoutes`, and
  `ui.ts` attaches the pages, the nav item and the Home link with `withPages`. `api/mount.ts` and
  `ui/routes.ts` are gone.
- The example dashboard templates stay scaffold (`apps/web/src/plugins/analytics/dashboards/`),
  contributed under `analytics:dashboardTemplates` from the server assembly. Seeding a new
  organisation (`onTenantCreated`), the demo seed and the lazy seeding on
  `GET /api/analytics/pages` read every unit's templates from the context they are handed.
- The registries read the caller's units: `allCubes(ctx)`, `cubesFor(ctx, features)`,
  `factTables(ctx)`, `getFactTable(ctx, name)`, `DASHBOARD_TEMPLATES(ctx)`, `getTemplate(ctx, key)`,
  `listTemplates(ctx, features)` and the `contributed…(ctx)` readers, each memoised per unit list.
  `refreshFactTable`, `refreshAllFactTables`, `checkFactTableFreshness`, `ensureDefaultDashboards`
  and `recreateTemplates` take `{ db, units }` (any kit context) where they took `db`.
  `buildSemanticLayer(ctx, db, features)` hands drizzle-cube `allTables(db)`.
- drizzle-cube and the peers its charts need (`recharts`, `d3`, `react-grid-layout`, `react-is`)
  are the package's own `dependencies`. The `@nivo/heatmap` stub is still the manifest's
  `dev.aliases`, now `src/ui/lib/nivo-heatmap.tsx` in the package.
- Every dashboard activity row is written with `recordActivityAs`, naming the request's actor.
- Imports moved: `analyticsExtensions` from `@rocketflare/plugin-analytics/server` (or
  `/contracts`), `CubeIsolationCase` from `@rocketflare/plugin-analytics/testing`, the wire
  contracts from `@rocketflare/plugin-analytics/contracts`.
- The tables, their columns, the routes, the `/cubejs-api` paths, the cube and member names, the
  tool names, the job type, the cron and the query keys are unchanged: no migration.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- On kit 1.x, move from the tree to the package in two steps, as `pnpm plugin upgrade analytics`
  prints them: keep the diffs it writes of any file you changed under
  `apps/web/src/plugins/analytics/`, `pnpm plugin remove analytics` (its tables stay), then
  `pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@analytics-v4.0.0 --subdir plugins/analytics`.
  `pnpm db:generate` then finds nothing to do.
- Carry any edit you made to the routes, the pages, the dashboard templates or the CLI commands
  into the same file in the new scaffold; an edit to the old `api/mount.ts` or `ui/routes.ts` goes
  into `server.ts` or `ui.ts`.
- A cube, fact table or dashboard template you added inside the old tree's engine files goes into
  the same file under `packages/plugin-analytics/src/`, or, better, into a unit of your own as a
  contribution: `extensions: analyticsExtensions({ cubes, cubeIsolationCases, factTables,
  dashboardTemplates })`.
- Code of your own that called a registry or a fact-table function passes the context it has:
  `refreshAllFactTables(ctx)` rather than `refreshAllFactTables(ctx.db)`, `allCubes(ctx)` rather
  than `allCubes()`.
- Code of your own that imported `analyticsServer` from the plugin's `index.ts` imports it from
  `apps/web/src/plugins/analytics/server.ts`.

## Conflicts to expect

Only in scaffold files the app edited: the routes, the pages, the dashboard templates, the CLI
commands, and the two mounts, which become the assembly files.

## Verify

- `pnpm test api ui src/plugins/analytics` passes, and
  `TEST_KIT_PACKAGES=plugin-analytics pnpm test api packages/plugin-analytics/tests/api/cube-isolation.test.ts`
  passes.
- `pnpm plugin check` exits 0.
- Open **Analytics**: the Organisation Overview dashboard is listed and renders.
