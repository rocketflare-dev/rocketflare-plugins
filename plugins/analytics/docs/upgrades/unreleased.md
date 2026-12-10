---
version: unreleased
previous: 4.0.0
date: null
breaking: false
migrations: []
areas: [api, docs, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

drizzle-cube moves from 0.12.2 to 0.17.2, which takes its 2 MB MCP App HTML out of the Worker's startup graph (0.12.2's `drizzle-cube/mcp` imported it statically; from 0.13.0 the caller passes it in), and drizzle-cube itself now loads on first use, taking about 0.8 MB of code out of every cold start, with the same tools, cubes and routes. This release needs kit 1.2, whose mounts take a router loader.

- `/cubejs-api` is mounted as a loader, `() => import('./cubes/api').then(m => m.cubeApiRouter)` (`src/server.ts`): the kit imports the router, and drizzle-cube's compiler and Hono adapter with it, on the first request under the prefix, after its auth.
- The `tools` slot imports `src/tools/cube-tools.ts`, and `drizzle-cube/mcp` with it, when it is first called (an MCP tool list or an agent run).
- `tests/config/analytics-startup.test.ts` fails if a server-side entry (`server`, `public`, `contracts`, `schema`) imports a drizzle-cube runtime module statically again, and checks that the mount's loader resolves to the cube router.

- `package.json` and `plugin.json` pin `drizzle-cube` at `0.17.2`. The plugin never passes `app` to `getCubeTools`, so the `chart` tool stays unoffered.
- The MCP tools were reviewed and the tripwire fixture `tests/fixtures/drizzle-cube-mcp-tools.json` regenerated: the same three tools (`analytics_discover`, `analytics_validate`, `analytics_load`) with the same input schemas. Two field descriptions on `load` and `validate` are longer: `filters` says a wrapper holds one list, and `values` says how many values each operator takes.
- `tests/config/cube-tools-pinned.test.ts` passes `app: { html }` instead of `app: true`, the option's shape from 0.13.0.
- The README, the four `analytics-*` skills and `src/ui/CLAUDE.md` name 0.17.2. The cube API they describe (`defineCube(name, definition)`, `Measure.filters`, `CubeJoin`, the measure and dimension types) is the same in 0.17.2. The query skill also lists `notLike` and `notRegex`, which 0.12.2 already accepted.
- `plugin.json`'s kit range is `>=1.2.0 <2`. On kit 1.0 or 1.1 the loader fails the app's typecheck: stay on analytics 4.0.x there.
- Nothing else changed: no table, column, job type, cron, event, query key, grant, contract, route or tool name.

## How to apply

1. Take kit 1.2 first (`pnpm kit:upgrade`, then its porting note `lazy-route-mounts`: `apps/web/src/api/index.ts` mounts through `mountRouter`).
2. Run `pnpm plugin upgrade analytics --apply`. It replaces `packages/plugin-analytics/` and installs drizzle-cube 0.17.2.
3. If the app's own code imports `drizzle-cube` (its own cubes or dashboards), run `pnpm typecheck` and fix what it reports against the 0.17.2 types.
4. No migration: `pnpm db:generate` writes nothing.

## Conflicts to expect

- `pnpm-lock.yaml` → drizzle-cube 0.12.2 replaced by 0.17.2 → keep the upgrade's lockfile.

## Verify

1. `grep -c '"drizzle-cube": "0.17.2"' packages/plugin-analytics/package.json` prints `1`.
2. `TEST_KIT_PACKAGES=plugin-analytics pnpm test` passes, `cube-tools-pinned.test.ts` and `analytics-startup.test.ts` included.
3. `pnpm build`'s Worker report shows `plugin analytics` at about 0.06 MB, with no drizzle-cube in it.
4. `pnpm gate` passes.
