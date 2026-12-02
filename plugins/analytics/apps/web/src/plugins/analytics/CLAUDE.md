# `analytics` — the analytics plugin (D31, Phase C)

Dashboards, the semantic layer, the drizzle-cube API and one example fact table. It was the kit's
§8 until 0.6.0; it is now a plugin, and the kit knows nothing about drizzle-cube.
`docs/CONCEPTS.md` §8 is the pointer, this directory is the reference.

Install: `pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git --subdir plugins/analytics --apply`
— it is in `.rocketflare.json` `defaultPlugins`, so `bash scripts/bootstrap.sh` installs it for you.
Requires kit `>=0.7.0` and declares `requires.pluginApi: "1"`, which is what holds it STRICTLY to
the import rule below rather than merely warning about it.

## The four published entries, and nothing else

| Entry | What it declares |
|---|---|
| `index.ts` | `mounts` (`/api/analytics`, `/cubejs-api`), `apiPrefixes`, `tools` (drizzle-cube's MCP tools — below), the refresh `jobHandlers`, `scheduledTasks['15 * * * *']`, `grants` for `Dashboard` / `Analytics`, `visibilityResources`, `hooks` — plus the extension helpers another plugin imports |
| `ui/index.ts` | the `UiPlugin`: three lazy routes, one nav item and one Home quick link (from its mount, `ui/routes.ts`), the query-key family |
| `@rocketflare/shared/plugins/analytics/index` | the contracts, the two CASL subjects, the `analytics.refresh-facts` job, the realtime root |
| `apps/cli/src/plugins/analytics/index.ts` | `rocketflare analytics pages list \| check-facts \| refresh-facts` |

Everything else here is private. Core reaching past those four, or another plugin doing it, is a
`tests/config/plugins.test.ts` failure rather than a convention.

## Engine and scaffold

`plugin.json` sorts every file (`scaffold`, `entries`), ahead of plugins moving into packages:

- **Scaffold** — the example an app is handed to rewrite: the dashboard routes (`api/**`), the
  pages (`ui/pages/**`), the UI mount (`ui/routes.ts`), the example dashboard templates
  (`dashboards/**`), the CLI commands, and the tests that drive them (`tests/{api,ui}/routes/**`).
- **Engine** — everything else: the cubes and their `/cubejs-api` router (`cubes/api.ts`, the
  plugin's own query surface, proven by `tests/api/cube-isolation.test.ts`, so not an example),
  the fact tables, the job, the cron, the tools, the services, the hooks and the components.
- **Two mounts** are the only files the engine reaches the scaffold through: `api/mount.ts` (the
  dashboard router, and the example templates the plugin contributes to its OWN
  `analytics:dashboardTemplates` extension key) and `ui/routes.ts` (the lazy pages, nav, Home link).
- **Three entries** are the scaffold's door into the engine: `public.ts` (the services each route
  calls, the template type, the tables the route tests read), `ui/public.ts` (the hooks and
  components a page is built from) and `ui/public-light.ts` (the hooks and the form modal without
  the dashboard components, so `DashboardListPage` does not load drizzle-cube). `entries.ui` lists
  both UI files.

**Routes are thin.** Each handler validates, calls ONE `…As(ctx, …)` service in
`services/pages.ts` (or `serveCubeApiAs` in `services/cube-api.ts`) with the request context whole
and the raw path id, and answers. The service guards, checks the id, finds the row, applies the
template rule and records the activity, in that order, so a rewritten route cannot drop a check.

## Where this plugin reaches the host

**One sentence, and it is checked**: *a plugin imports only from declared entries, and receives
everything else as injected context* (`docs/plugin-api.md`). In practice:

| Layer | Entry |
|---|---|
| routes → services | `requestCtx(c)`, handed whole to one service whose parameter is `ctx: RequestCtx` — **the annotation is required**, or `ctx.notFound(...)` does not narrow |
| the cron task | `TenantCronCtx` from `perTenantTask`, one organisation per call, in `services/scheduled.ts` |
| the refresh job | `JobCtx` via `jobCtx(raw)`, adapted once in `jobs/refresh-facts.ts` |
| hooks | `HookCtx` / `SeedCtx` |
| table files | `@/db/schema/kit`, **by relative path** — drizzle-kit bundles them and resolves no alias |
| `ui/index.ts`, `ui/routes.ts` | `@/plugins/api/ui-wiring` only (they ship in the MAIN bundle) |
| pages and their components | `@/plugins/api/ui` |
| tests | `@testkit/integration` (the harness) and `@testkit/unit` (the context builders) |
| the CLI half | `../api` |

Three escapes, each deliberate and each in one file: `extensions()` / `extensionSources()` and
`allTables()` from `@/plugins/api/peers` (`extensions.ts`, `services/semantic-layer.ts`), and `ctx.detached()` for
the cube security context, which drizzle-cube calls where no request exists.

Every kit table this plugin names — `tenants`, `users`, `groups`, `group_types`, `activity_events`,
`tenant_users` — comes from `@/db/schema/kit`, so the cubes and the fact-table registry are plain
module-scope consts. The one exception is `group_members`, which the schema kit does not export and
which one test reads through `allTables()`, inside a hook.

**`services/visibility.ts` is the plugin's own half of D29.** The kit publishes what it takes to
DECLARE a restrictable resource and reads that declaration; it does not publish
`grantsForResources`, `setResourceGroups` or `resolveRequestedVisibility`, so they live here, over
this plugin's own registry entry, keeping both rules: a group id is checked against the tenant
before it is stored, and a member may share only with groups they are in (403 `group_not_yours`).

## The three rules this plugin exists to demonstrate

**Cubes scope themselves, and nothing else does it for them.** Every cube filters on
`tenantIdOf(ctx)` inside its own `sql()`; drizzle-cube joins whatever a query asks for and adds no
second line of defence, so `tests/api/cube-isolation.test.ts` is mandatory and its coverage
assertion compares the case keys to `allCubes()`. A cube with no case fails the host's suite.
`cubes/CLAUDE.md` is the detail.

**Another plugin may contribute, and it is narrowed loudly.** `extensions.ts` reads every installed
plugin's `extensions` for `analytics:{cubes,factTables,dashboardTemplates,cubeIsolationCases}`,
zod-narrows each, and THROWS naming the contributing plugin when it cannot. `unknown[]` at the core
boundary is the point (D31 decision 6): the kit stays ignorant of what a "cube" is.

**Three registries are FUNCTIONS, not consts, and that is load-bearing.** `allCubes()`,
`factTables()` and `DASHBOARD_TEMPLATES()` compose in what other plugins contributed, which means
reading the server plugin barrel — and that barrel imports this plugin. Evaluated at module scope
one side finds it still `undefined`, and the failure is `undefined.flatMap` at IMPORT time: the
Worker never starts, and which entry point loses the race depends on nothing a reader can see. Read
at call time, live bindings are always resolved; each memoises. The same rule put
`sharedWithMyGroups` and `accessScopeOf` in the kit's leaf `api/services/access-sql.ts` and made its
`visibilityResources()` a function.

## Bundle boundaries

`dashboards/` is pure data the BROWSER may import; the engine's registry
(`services/dashboard-templates.ts`) composes in every plugin's templates and therefore drags the
whole Worker — keep the UI on `dashboards/registry`. `ui/index.ts` and `ui/routes.ts` ship in the
main bundle, so every page is `lazy(() => import(...))` and
drizzle-cube, recharts, d3 and react-grid-layout stay inside the analytics chunk
(`grep -c recharts apps/web/dist/ui/assets/index-*.js` must be 0).
`drizzle-cube-theme.css` sits beside the library's own stylesheet in `CubeClientProvider`, so a
bare kit carries none of it.

## What the host has to do by hand

A plugin edits no toml, no `package.json` and no core file. `pnpm plugin add` prints these; this is
the list:

- `[triggers].crons` in BOTH wrangler tomls gains `"15 * * * *"`, and `[assets].run_worker_first`
  gains `/cubejs-api`, `/cubejs-api/*` (the parity test reads `API_PREFIXES`, so a forgotten one
  fails the gate rather than silently serving the app shell). `/mcp` is the kit's own.
- Nothing in `apps/web/vite.config.ts`. The kit (0.50.0 and later) reads `plugin.json`: `/cubejs-api`
  is proxied in dev because it is in `apiPrefixes`, and `dev.aliases` points `'@nivo/heatmap'` at
  `ui/lib/nivo-heatmap.tsx` (drizzle-cube's heat-map chunk names that optional peer and the build
  fails without it). Upgrading from 3.16.1 or earlier, `pnpm plugin upgrade` removes the two lines
  the old `coreEdits` wrote there.
- `pnpm db:generate --name plugin-analytics-<version>`, then `pnpm db:migrate`.

## The cube tools over MCP (and agent runs)

`tools/cube-tools.ts` offers drizzle-cube's own MCP tools — `discover`, `validate`, `load` from
`getCubeTools` (`drizzle-cube/mcp`) — through `ServerPlugin.tools` as `analytics_discover`,
`analytics_validate` and `analytics_load`, with `surfaces: ['mcp', 'agents']` (never the chat
panel). The plugin has no `/mcp` of its own: the app's `/mcp` lists these tools under its own OAuth
sign-in, exposure modes, `mcp:read` scope, rate limits and call log.

- **Same doors, same answers.** Each call compiles against `services/semantic-layer.ts` (the one
  `/cubejs-api` uses), under the security context `/cubejs-api` would build for the same reader
  (`toolSecurityContext`, pure: tenant, role, admin level and groups by type from `ToolCtx.requester`,
  which the kit resolves — no membership query here), inside
  `withStatementTimeout`. `tests/api/cube-tools.test.ts` proves the answers equal `/cubejs-api`'s,
  that another organisation's rows never appear, and that `ActivityEvents` stays admin-only.
- **Not offered** to a run with no person behind it, nor to a reader without `read Analytics`.
- **The library's text, our names.** Input schemas are the library's JSON Schema through
  `z.fromJSONSchema`; descriptions are the library's, with its tool names prefixed and the sentence
  about `chart` dropped (`describeCubeTool`). A library refusal answers `{ error, hint }`, the kit's
  dead-end shape.
- **`chart` is not offered** (`EXCLUDED_CUBE_TOOLS`): it is an MCP App, a UI resource the app's MCP
  server does not serve.

### Upgrading drizzle-cube (by hand, every time)

The tools are the library's, so a drizzle-cube bump can change what clients and agents are handed.
`tests/config/cube-tools-pinned.test.ts` fails on any new, removed or changed tool and on a version
other than the one recorded. On a bump:

1. Run `pnpm --filter @rocketflare/web exec vitest run --project config src/plugins/analytics/tests/config/cube-tools-pinned.test.ts`
   and read what changed.
2. A new tool: add it to `CUBE_TOOLS` (title, annotations, `readsContent` — is it still read-only?) or to
   `EXCLUDED_CUBE_TOOLS` with the reason. A removed one: delete it from whichever list held it.
3. A changed description: check `describeCubeTool` still renames every tool reference and still
   drops what is not offered. A changed input schema: check it still converts
   (`z.fromJSONSchema`) and what a client now has to send.
4. Regenerate `tests/fixtures/drizzle-cube-mcp-tools.json` with the command in that test file's
   header (it records the installed version too), run `pnpm lint:fix` (Biome formats the JSON),
   then run `tests/api/cube-tools.test.ts`.

## Things that moved and are not coming back

The kit's old `db:refresh-facts` and `db:check-facts` web scripts were `apps/web/scripts/*.ts`,
which is not a directory a plugin may own. They are `rocketflare analytics refresh-facts` and
`check-facts` now: one organisation rather than every tenant, over a route rather than a bare
`DATABASE_URL`, and the refresh ENQUEUES (`analytics.refresh-facts`) because a route never runs
long work. The `:15` cron is a `perTenantTask`: one organisation per call, never one that turned analytics off.

The fact table is `analytics_tenant_activity_daily_facts` — the `<id>_*` rule. There is no
compatibility path (D31 decision 7): an app that carried the kit's `tenant_activity_daily_facts`
sees it dropped and the new one rebuilt by the next cron. `analytics_pages` and
`analytics_page_groups` already carried the prefix, so their ROWS survive untouched.
