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

drizzle-cube moves from 0.12.2 to 0.17.2, which takes its 2 MB MCP App HTML out of the Worker's startup graph (0.12.2's `drizzle-cube/mcp` imported it statically; from 0.13.0 the caller passes it in), with the same tools, cubes and routes.

- `package.json` and `plugin.json` pin `drizzle-cube` at `0.17.2`. The plugin never passes `app` to `getCubeTools`, so the `chart` tool stays unoffered.
- The MCP tools were reviewed and the tripwire fixture `tests/fixtures/drizzle-cube-mcp-tools.json` regenerated: the same three tools (`analytics_discover`, `analytics_validate`, `analytics_load`) with the same input schemas. Two field descriptions on `load` and `validate` are longer: `filters` says a wrapper holds one list, and `values` says how many values each operator takes.
- `tests/config/cube-tools-pinned.test.ts` passes `app: { html }` instead of `app: true`, the option's shape from 0.13.0.
- The README, the four `analytics-*` skills and `src/ui/CLAUDE.md` name 0.17.2. The cube API they describe (`defineCube(name, definition)`, `Measure.filters`, `CubeJoin`, the measure and dimension types) is the same in 0.17.2. The query skill also lists `notLike` and `notRegex`, which 0.12.2 already accepted.
- Nothing else changed: no table, column, job type, cron, event, query key, grant, contract, route or tool name. The kit range is still `>=1.0.0 <2`.

## How to apply

1. Run `pnpm plugin upgrade analytics --apply`. It replaces `packages/plugin-analytics/` and installs drizzle-cube 0.17.2.
2. If the app's own code imports `drizzle-cube` (its own cubes or dashboards), run `pnpm typecheck` and fix what it reports against the 0.17.2 types.
3. No migration: `pnpm db:generate` writes nothing.

## Conflicts to expect

- `pnpm-lock.yaml` → drizzle-cube 0.12.2 replaced by 0.17.2 → keep the upgrade's lockfile.

## Verify

1. `grep -c '"drizzle-cube": "0.17.2"' packages/plugin-analytics/package.json` prints `1`.
2. `TEST_KIT_PACKAGES=plugin-analytics pnpm test` passes, `cube-tools-pinned.test.ts` included.
3. `pnpm gate` passes.
