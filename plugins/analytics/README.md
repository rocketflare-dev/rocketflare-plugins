# @rocketflare/plugin-analytics

Dashboards, a tenant-scoped semantic layer and MCP tools for a Rocketflare app, built on
[drizzle-cube](https://www.drizzle-cube.dev). Everyone in an organisation gets **Analytics** in the
side nav: dashboards over the organisation's own data (`/analytics`), a query builder over the
cubes (`/analytics/explore`), dashboards restricted to groups, notebooks where a person asks
questions in plain words and an agent on the organisation's own chat model answers from the cubes
(`/analytics/notebooks`), and an hourly fact table. The same
cubes answer `/cubejs-api/v1` (the Cube.js-compatible query API) and three tools offered to MCP
clients and agent runs (`analytics_discover`, `analytics_validate`, `analytics_load`). Every cube
filters on the reader's organisation inside its own SQL, and a test proves it for every cube,
contributed ones included. Any other unit adds cubes, fact tables, dashboard templates and their
isolation cases through `extensions`, without importing this package's internals.

## Install

Needs kit 1.14 or later from its next release (the notebooks' model comes from the kit's
`openChat`); 4.1.x runs on kit 1.2 to 1.13, 4.0.x on kit 1.0 and 1.1, and 3.x is the tree plugin
for kit 0.50 to 0.52. No other plugin, no bindings and no secrets. It is opt-in: the bootstrap
does not install it.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@analytics-v4.1.1 --subdir plugins/analytics
pnpm plugin add … --apply
pnpm db:generate --name plugin-analytics-4.0.0 && pnpm db:migrate
```

The first command prints the plan and stops; `--apply` installs. The plan lists what a plugin
cannot write in the app's files, and `pnpm provision cloudflare <env>` writes it: both wrangler
tomls gain the `15 * * * *` cron and `/cubejs-api`, `/cubejs-api/*` in `[assets]
run_worker_first`. Nothing goes into `vite.config.ts`: the dev server proxies `/cubejs-api` because
it is an `apiPrefixes` entry, and the `@nivo/heatmap` stub is the manifest's `dev.aliases`. Then
`pnpm dev`, sign in and open **Analytics**: a new organisation has the Organisation Overview
dashboard; one created before the install gets it the first time the list is opened. Notebooks
answer with the organisation's chat model, so they need one configured (or the platform's); with
none, the notebook's chat answers 503 `ai_not_configured`. Release notes:
`docs/upgrades/` beside this package.

| Area | What you get |
|---|---|
| UI | **Analytics** and **Notebooks** in the side nav and a Home quick link; `/analytics`, `/analytics/explore`, `/analytics/:pageId`, `/analytics/notebooks`, `/analytics/notebooks/:id` |
| Semantic layer | `Users`, `TenantUsers` ("Members"), `ActivityEvents` (admin-level readers only) and `TenantActivityDaily`, plus every contributed cube |
| API | `/api/analytics` (dashboards: list, read, create, update, delete, reset, restrict to groups; notebooks: list, read, create, update, share, delete; fact-table status and rebuild, admin-level), `/cubejs-api/v1/{meta,load,sql,dry-run,explain,batch}` (at most 50 queries per batch, 20 s per statement), `/cubejs-api/v1/agent/chat` (the notebook's agent, 20 requests a minute per person) |
| Notebooks | drizzle-cube's agentic notebook over the organisation's chat model (`openChat`): its spend is recorded as chat, labelled `analytics`, under the chat and unit budgets; the agent's queries run as the reader |
| MCP and agents | `analytics_discover`, `analytics_validate`, `analytics_load` (`surfaces: ['mcp', 'agents']`, never the chat panel) |
| Background | `analytics_tenant_activity_daily_facts`, rebuilt per organisation by the `15 * * * *` cron (`perTenantTask`); the `analytics.refresh-facts` job rebuilds one organisation on demand |
| Data | `analytics_pages`, `analytics_page_groups`, `analytics_notebooks`, `analytics_notebook_groups`, `analytics_tenant_activity_daily_facts`, all tenant-scoped with row-level security |
| CLI | `rocketflare analytics pages list \| check-facts \| refresh-facts` |
| Skills | `analytics` (start here), `analytics-cubes`, `analytics-queries`, `analytics-dashboards` |

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`, and `drizzle-cube` with the peers its
charts need (`recharts`, `d3`, `react-grid-layout`, `react-is`), as the package's own
`dependencies`. Its tests also import `@rocketflare/kit-core` and `@rocketflare/kit-testkit`
(`devDependencies`).

Imported by: the app's plugin barrels (`apps/web/src/plugins/schema.ts` and
`packages/shared/src/plugins/index.ts` import the package; `server.ts` and `ui.ts` import the
scaffold's assembly files), its scaffold (below), and a unit that contributes a cube (`./server`
for `analyticsExtensions`, `./testing` for the `CubeIsolationCase` type).

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: the `/cubejs-api` mount, the tools, the job, the cron, the grants, dashboards and notebooks as visibility resources, the hooks) and `public.ts`, `extensions.ts` (the four registries other units fill, zod-narrowed per unit list), `visibility.ts` and `testing.ts` |
| `src/contracts/` | the `SharedPlugin`, the two CASL subjects (`Dashboard`, `Analytics`), the `analytics.refresh-facts` job, the wire contracts, `analyticsExtensions` and the extension keys |
| `src/cubes/` | one file per cube, `security.ts` (the security context and `tenantIdOf`), `api.ts` (the `/cubejs-api` router), `index.ts` (`allCubes(ctx)`, `cubesFor(ctx, features)`); `CLAUDE.md` before writing a cube |
| `src/jobs/` | `refresh-facts.ts`, the `analytics.refresh-facts` handler |
| `src/schema/` | the dashboard and notebook tables; `facts/` holds the fact tables |
| `src/services/` | `pages.ts` and `notebooks.ts` (one `…As(ctx, …)` service per route), `notebook-chat.ts` (the notebook's agent stream) and `agent-provider.ts` (drizzle-cube's `LLMProvider` over the kit's `ChatClient`), `cube-api.ts` (`serveCubeApiAs`), `semantic-layer.ts` (the one compiler both doors use), `cube-limits.ts`, `dashboard-templates.ts` (the template registry and seeding), `fact-tables/` (registry, rebuild, freshness), `hooks.ts`, `scheduled.ts` |
| `src/tools/` | `cube-tools.ts`, drizzle-cube's MCP tools offered through `tools` |
| `src/ui/` | the engine's UI half (`index.ts`, no pages), the components and hooks the pages call (`public.ts`, `public-light.ts`), the drizzle-cube theme, the `@nivo/heatmap` stub (`lib/`) |
| `skills/` | the four agent skills `plugin add` installs under `.claude/skills/` |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`api`, `config`, `ui`); `fixtures/` holds the pinned drizzle-cube tool list |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (no dashboard routes) and the contribution helpers (`analyticsExtensions`, `ANALYTICS_EXTENSION_KEYS`, `AnalyticsContribution`)
- `./public`: `./src/public.ts`, what the scaffold's routes and tests call (the page and notebook services, the template type, the tables)
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks and components a page is built from (drizzle-cube included; lazy)
- `./ui/public-light`: `./src/ui/public-light.ts`, the same without the dashboard components, for the list page
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin`, the contracts, `analyticsExtensions`
- `./schema`: `./src/schema/index.ts`, the tables, which the schema barrel re-exports
- `./testing`: `./src/testing.ts`, `CubeIsolationCase` and the UI fixtures the scaffold's page tests read

## How it works

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/analytics/server.ts`: the server assembly, `withRoutes(analyticsEngine, { mounts, extensions })`: `/api/analytics`, and the example templates contributed under `analytics:dashboardTemplates`
- `apps/web/src/plugins/analytics/ui.ts`: the UI assembly, `withPages(analyticsUiEngine, { routes, nav, homeLinks })`, every page lazy
- `apps/web/src/plugins/analytics/api/routes/analytics-pages.ts`: `/api/analytics`, thin over `./public`
- `apps/web/src/plugins/analytics/dashboards/**`: the example templates (pure data the browser may import; `DASHBOARD_PATTERNS.md` is the layout guide)
- `apps/web/src/plugins/analytics/ui/pages/{DashboardListPage,DashboardViewPage,QueryBuilderPage}.tsx`, and the notebooks' `NotebookListPage`, `NotebookViewPage` and `NotebookComposer.tsx` (whose suggested questions are about the plugin's own cubes: an app with cubes of its own rewrites them)
- `apps/web/src/plugins/analytics/tests/{api,ui}/routes/**`: the tests that drive them
- `apps/cli/src/plugins/analytics/index.ts`: the CLI commands

**`/cubejs-api` is the engine's.** Its paths are drizzle-cube's protocol (the Hono adapter
registers absolute `/cubejs-api/v1/…` paths), it is the query surface the cube tools answer
exactly as, and its tenant scoping is what `tests/api/cube-isolation.test.ts` proves. So the
engine mounts it itself and names it in `apiPrefixes`; the assembly attaches only `/api/analytics`.
The engine mounts it as a loader, and the `tools` slot imports the cube tools when first called, so
drizzle-cube is not part of Worker startup (`tests/config/analytics-startup.test.ts`). The
assembly's `/api/analytics` mount is a loader too, and the refresh job, the hourly task and the two
hooks are `lazyHandler`s (kit 1.2), so the dashboards service, the fact-table rebuild and the
default dashboards load on first use: startup holds the declarations, the contracts and the schema.

**The registries read the caller's units.** `allCubes(ctx)`, `factTables(ctx)` and
`DASHBOARD_TEMPLATES(ctx)` are this package's own entries plus every installed unit's
contributions, read with `extensions(ctx, key)` over `ctx.units` and memoised per unit list. Every
context the kit builds carries the units: a request, a job, a cron turn, a tool
(`toolCtx(ctx).units`), `onTenantCreated`'s last argument and the seed hooks' context. The
plugin's own example templates are contributions too (from the assembly), so an app that replaces
them changes no engine file, and one that deletes them all leaves the registry empty, which is
allowed. A contribution that does not parse throws, naming the units that contributed under the
key.

**Same doors, same answers.** `/cubejs-api` and the three tools compile against
`services/semantic-layer.ts` (the caller's units' cubes, `allTables(db)` as the schema, feature
filtering per call) under the same security context (tenant, role, admin level, groups by type),
inside `withStatementTimeout`. The tools are not offered to a run with no person behind it, nor to
a reader without `read Analytics`. drizzle-cube's `chart` tool is not offered: it is an MCP App,
which the app's MCP server does not serve.

**Seeding is idempotent and lazy.** `onTenantCreated` copies every template into the new
organisation's `analytics_pages`; `GET /api/analytics/pages` does the same on every read (the
`(tenant_id, slug)` unique index), so a swallowed hook failure and a template added later both
reach a tenant on its first view. A template behind a feature the organisation does not have is
never listed or copied.

**Notebooks run the library's loop on the kit's model.** drizzle-cube's `handleAgentChat` drives
the turns; `/cubejs-api/v1/agent/chat` hands it `kitChatProvider` over the client
`openChat(c, { unitId: 'analytics' }).run` gives it. Before the stream, the kit refuses as JSON:
404 when analytics is closed to the reader, 429 `ai_budget_exceeded` when a chat cap or the
plugin's own cap is spent, 503 with no model. Inside it, the kit records each call's spend and
checks the caps again before the next call; a cap crossed mid-answer ends the stream with one
`error` event saying the budget is spent. The agent's tools query the cubes under the reader's
security context, through the same semantic layer and statement timeout as `/cubejs-api`.

**A notebook is private until shared.** Its saved config holds the answers (tool results and the
model's text), computed under its author's access, which a cube's group filter may narrow. So a
new notebook is `groups` with no grants: its author and admin-level readers see it. Its author, or
anyone who may `manage Dashboard`, shares it with groups (a member, only groups they are in) or the
organisation; a reader it is shared with may open it and ask questions, but not change, share or
delete it. A notebook the reader may not see answers 404, as a dashboard does.

## Where a new thing goes

- A cube over this app's tables: a file under `src/cubes/`, an entry in `ANALYTICS_CUBES`, a case
  in `tests/api/cube-isolation.test.ts` (the `analytics-cubes` skill walks through it).
- A cube from another unit: `extensions: analyticsExtensions({ cubes, cubeIsolationCases })` in
  that unit's server entry, and `"requires": { "plugins": ["analytics"] }` in its manifest.
- A dashboard the app ships: a template under the scaffold's `dashboards/` (the
  `analytics-dashboards` skill).
- A fact table: a schema file under `src/schema/facts/`, a `queries/<name>.ts` SELECT builder and
  an entry in `src/services/fact-tables/registry.ts`, or `analyticsExtensions({ factTables })`
  from another unit.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file.
- Every cube filters on `tenantIdOf(ctx)` inside its own `sql()`; drizzle-cube adds no second line
  of defence. A cube with no isolation case fails `cube-isolation.test.ts`'s coverage assertion.
- Nothing reads a registry at module scope: the units arrive with the context.
- No module a server-side entry reaches imports a drizzle-cube runtime module statically: drizzle-cube
  is reached only through `cubes/api.ts` (behind the mount's loader) and `tools/cube-tools.ts`
  (behind `tools`).
- A new job, task or hook body is registered with `lazyHandler(() => import('./x'), 'name')` from
  `@rocketflare/kit-sdk/units`, never imported statically into `server.ts` or `tasks.ts`.
- Tables, job types, events and routes are namespaced with the plugin's id (`analytics_*`,
  `analytics.*`, `/api/analytics`); `/cubejs-api` is the one protocol prefix, declared in
  `apiPrefixes`.
- `TenantUsers`' `ownerCount`, `adminCount` and `memberCount` name built-in roles: frozen reporting
  measures that decide no access (the manifest's `shapeExceptions`).

## Upgrading drizzle-cube (by hand, every time)

drizzle-cube is pinned (0.17.2), and its MCP tools are pinned with it.
`tests/config/cube-tools-pinned.test.ts` fails on any new, removed or changed tool and on a version
other than the one recorded. On a bump: run that test and read what changed; add a new tool to
`CUBE_TOOLS` (title, annotations, `readsContent`) or to `EXCLUDED_CUBE_TOOLS` with the reason;
check `describeCubeTool` still renames every tool reference; regenerate
`tests/fixtures/drizzle-cube-mcp-tools.json` with the command in that test's header; run
`tests/api/cube-tools.test.ts`.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI. In an app they
run on request: `TEST_KIT_PACKAGES=plugin-analytics pnpm test`. The scaffold's route tests run
in the app's own gate. `pnpm --filter @rocketflare/plugin-analytics typecheck` compiles the package
alone.
