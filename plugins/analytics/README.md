# analytics

> Dashboards, a tenant-scoped semantic layer and MCP tools for your Rocketflare app, built on
> [drizzle-cube](https://www.drizzle-cube.dev).

An opt-in plugin: a fresh copy of the kit does not have it, and `/rf-plugin add analytics` (or the
commands below) adds it. Everything it answers is scoped to the reader's organisation.

## What it adds

| Area | What you get |
|---|---|
| UI | **Analytics** in the side nav and a Home quick link: `/analytics` (dashboards), `/analytics/explore` (a query builder over the cubes) and `/analytics/:pageId` (one dashboard). New organisations get a set of default dashboards |
| Semantic layer | drizzle-cube cubes over the kit's own data — `ActivityEvents`, `Users`, `Members`, `TenantUsers` and `TenantActivityDaily` — each filtering on the reader's tenant inside its own SQL. `ActivityEvents` answers admin-level readers only; other readers get no rows |
| API | `/api/analytics` (dashboards: list, read, create, update, delete, restrict to groups), `/cubejs-api/v1` (the Cube.js-compatible query API: `meta`, `load`, `sql`, `dry-run`, `explain`, `batch`, at most 50 queries per request). Every statement runs under a 20-second limit |
| MCP and agents | drizzle-cube's own MCP tools as `analytics_discover`, `analytics_validate` and `analytics_load`, served by the app's MCP server (`/mcp`, with its OAuth sign-in) and offered to agent runs — not to the chat panel. Read-only, so they are listed under the default "all read-only tools" exposure |
| Background work | One fact table, `analytics_tenant_activity_daily_facts`, rebuilt every hour by the `15 * * * *` cron; the `analytics.refresh-facts` job refreshes one organisation on demand |
| Data | `analytics_pages`, `analytics_page_groups`, `analytics_tenant_activity_daily_facts` — all tenant-scoped with row-level security |
| CLI | `rocketflare analytics pages list`, `rocketflare analytics check-facts`, `rocketflare analytics refresh-facts` |
| Agent skills | `analytics` (start here: health check and routing), `analytics-cubes` (define and extend cubes, the isolation test), `analytics-queries` (query the API, ask Claude or ChatGPT through the app's MCP server), `analytics-dashboards` (dashboards, templates, group visibility) |

Other plugins can contribute cubes, fact tables, dashboard templates and isolation cases through
`extensions`; the plugin reads and validates them, failing loudly and naming the contributor when
one is malformed.

## Requirements

- Rocketflare kit **0.50.0** or later (`minKit`; earlier plugin releases support older kits).
  0.50.0 reads the manifest's `dev` block, which carries the `@nivo/heatmap` alias. The
  hourly rebuild is a `perTenantTask`, which 0.48.0 added, so it skips an organisation that turned
  analytics off; the cube tools answer `egress` (0.47.0); kit 0.41.0 owns `/mcp`, so an app
  upgrading past it upgrades this plugin in the same sitting.
- No other plugin, no bindings and no secrets.
- npm dependencies the install adds to `apps/web`: `drizzle-cube` (pinned 0.12.2), `recharts`, `d3`,
  `react-grid-layout`, `react-is`.

## Install

The first command prints the plan and stops, the second applies it:

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@analytics-v3.18.0 --subdir plugins/analytics
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@analytics-v3.18.0 --subdir plugins/analytics --apply
pnpm db:generate --name plugin-analytics-3.18.0 && pnpm db:migrate
```

The plan lists the steps a plugin cannot make in your files, and `pnpm provision cloudflare <env>`
writes them: both wrangler tomls gain the `15 * * * *` cron, and `/cubejs-api`, `/cubejs-api/*` in
`[assets] run_worker_first`. Nothing goes into `apps/web/vite.config.ts` (kit 0.50.0 and later):
the dev server proxies `/cubejs-api` because it is one of the plugin's `apiPrefixes`, and the
`@nivo/heatmap` alias is the `dev` block in `plugin.json`.

## First run

1. `pnpm dev`, sign in, and open **Analytics**. An organisation created before the install gets its
   default dashboards the first time the list is opened.
2. Open **Explore** to build a query over the cubes.
3. `rocketflare analytics check-facts` shows whether the fact table is fresh;
   `rocketflare analytics refresh-facts` rebuilds it for your organisation now instead of at `:15`.

## Using it with your coding agent

Ask for what you want — "add a revenue measure to the orders cube", "show me active users by week",
"connect Claude Desktop to our analytics" — and the `analytics-*` skills take it from there. They
know this plugin's conventions (tenant scoping, frozen member names, the isolation test) as well as
drizzle-cube's. drizzle-cube's own [Claude Code plugin](https://www.drizzle-cube.dev/ai/claude-code-plugin/)
is an optional complement.

## Permissions and data

- Owners, admins and support can manage dashboards; members can read them. Everyone with a
  membership can query the cubes.
- Every cube filters on the reader's tenant itself — drizzle-cube adds no second line of defence — so
  every cube, contributed ones included, must have a case in the plugin's cube-isolation test, and
  the host's suite fails if one is missing.
- Dashboards can be restricted to groups; a restricted dashboard answers the same 404 as a missing
  one.
- `/cubejs-api` accepts a session or an API key, and answers only for that key's tenant.
- The `analytics_*` tools answer as the person who connected the client (or who started the agent
  run), in that organisation, exactly as `/cubejs-api` would answer them — `ActivityEvents` stays
  admin-only. A run with no person behind it is offered none. MCP clients connect with OAuth
  through the app's own sign-in; API keys do not work on `/mcp`.

## Known gaps

- drizzle-cube is pinned to 0.12.2. Its MCP tools are pinned with it: a drizzle-cube upgrade is
  reviewed tool by tool (the plugin `CLAUDE.md`, "Upgrading drizzle-cube"), never absorbed.
- drizzle-cube's `chart` tool is not offered: it is an MCP App (a UI resource), which the app's MCP
  server does not serve.
- One example fact table; anything else you model is yours to add (the `analytics-cubes` skill
  walks through it).

## More

- [`CLAUDE.md`](apps/web/src/plugins/analytics/CLAUDE.md) — the plugin's reference: entries, rules,
  bundle boundaries.
- [`cubes/CLAUDE.md`](apps/web/src/plugins/analytics/cubes/CLAUDE.md) — writing a cube.
- [Upgrade notes](docs/upgrades/) — one per release.
- The kit: [plugins](https://github.com/rocketflare-dev/rocketflare/blob/main/docs/CONCEPTS.md#16-plugins)
  and [analytics](https://github.com/rocketflare-dev/rocketflare/blob/main/docs/CONCEPTS.md#8-analytics)
  in `docs/CONCEPTS.md`.
