/**
 * `analytics` — the analytics plugin's SERVER entry (D31, Phase C).
 *
 * One of the four published files a plugin has (this, `./ui`, the shared entry and the CLI one);
 * everything else under this directory is private, which is what lets the plugin's own semver
 * cover a knowable surface. `tests/config/plugins.test.ts` enforces it: nothing outside the plugin
 * may name a file inside it except the five barrel lines.
 *
 * Read this file top to bottom and you have the whole server half: two mounts and the extra prefix
 * the cube API needs, drizzle-cube's MCP tools offered to MCP clients and agents, the fact-refresh job, the hourly cron, the two CASL subjects with their
 * grants, dashboards and notebooks as restrictable resources, and what a new organisation and the demo seed get.
 *
 * **It is also the boundary.** The registration slots below are the KIT's shapes — a `JobHandler`,
 * a `ScheduledTask`, the hook signatures — while everything the plugin's own code is written
 * against is the plugin surface. So the adapters (`jobCtx`, `cronCtx`, and the two hook spreads)
 * are called here, once each, and nowhere else. That is the sentence the whole contract makes
 * true: *a plugin imports only from declared entries, and receives everything else as injected
 * context.*
 *
 * **Everything here was core until 0.6.0.** `Dashboard` and `Analytics` left `CORE_SUBJECTS` and
 * the kit's ability matrix; `/cubejs-api` left `CORE_API_PREFIXES`; the `15 * * * *`
 * entry left `CORE_SCHEDULED_TASKS` and both tomls' `[triggers]`; `ensureDefaultDashboards` left
 * `onTenantCreated`; the dashboards entry left `CORE_VISIBILITY_RESOURCES`. The kit is bare, and
 * this file is what puts analytics back.
 */

import { toolCtx } from '@rocketflare/kit-sdk/ai'
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { lazyHandler } from '@rocketflare/kit-sdk/units'
import {
  ANALYTICS_REFRESH_FACTS_JOB,
  ANALYTICS_SUBJECT,
  analyticsShared,
  DASHBOARD_SUBJECT,
} from './contracts/index'
import { refreshFactTablesTask } from './tasks'
import { analyticsNotebookVisibility, analyticsPageVisibility } from './visibility'

/**
 * The bodies load on first use (`lazyHandler`, kit 1.2), so the fact-table rebuild and the default
 * dashboards are not part of Worker startup: only the keys, the cron and the adapters below are.
 */
const hooks = () => import('./services/hooks')
const onTenantCreated = lazyHandler(hooks, 'onTenantCreated')
const seedDemo = lazyHandler(hooks, 'seedDemo')

export const analyticsEngine = {
  shared: analyticsShared,
  /**
   * Two mounts. drizzle-cube's Hono adapter registers ABSOLUTE paths
   * (`/cubejs-api/v1/{load,meta,sql,batch,dry-run}`), so the raw request is forwarded rather than a
   * prefix-stripped one. No `requireFeature` here: analytics is a whole plugin, and not installing
   * it is how a deployment ships without it.
   *
   * There is no `/mcp` mount: the app owns `/mcp`, and an MCP client reaches the cubes through the
   * `tools` below, under the app's own sign-in, exposure, scopes, limits and call log.
   *
   * The router is a loader: the kit imports it on the first `/cubejs-api` request, so drizzle-cube
   * (its compiler and Hono adapter, about 0.8 MB) is not part of Worker startup.
   */
  mounts: [['/cubejs-api', () => import('./cubes/api').then(m => m.cubeApiRouter)]],
  /**
   * The prefix the kit's own router table does not already own (`/api` does). It matters in three
   * places: the SPA catch-all answers a JSON 404 under it instead of `index.html`, the Vite dev
   * proxy forwards it, and `[assets] run_worker_first` keeps it off Cloudflare's asset router — the
   * last one is a wrangler toml edit, so `pnpm plugin add` prints it as a numbered step and
   * `pnpm provision cloudflare <env>` writes it.
   */
  apiPrefixes: ['/cubejs-api'],
  /**
   * drizzle-cube's own MCP tools — `analytics_discover`, `analytics_validate`, `analytics_load` —
   * for MCP clients and agent runs, never the chat panel (`./tools/cube-tools.ts`). They compile
   * against the same semantic layer and security context as `/cubejs-api`. `toolCtx` adapts the
   * runtime's context here, once, as the other adapters below. The module (and drizzle-cube's
   * `mcp` entry with it) is imported on the first call, never at Worker startup.
   */
  tools: async ctx => {
    const { analyticsCubeTools } = await import('./tools/cube-tools')
    return analyticsCubeTools(toolCtx(ctx))
  },
  jobHandlers: {
    [ANALYTICS_REFRESH_FACTS_JOB]: lazyHandler(
      () => import('./jobs/refresh-facts'),
      'handleAnalyticsRefreshFacts'
    ),
  },
  /** The hourly per-tenant rebuild. The expression is also `plugin.json`'s `crons`. */
  scheduledTasks: { '15 * * * *': [refreshFactTablesTask] },
  /**
   * Additive only, over this plugin's own two subjects (CASL can take a rule back with `cannot`,
   * and a plugin that revoked a kit grant would change what every role may do merely by being
   * installed). The shape is exactly the matrix analytics had inside the kit: `analytics_pages`
   * CRUD is admin+ while every member may read a dashboard, and the cube API is `read` for
   * everybody because it is read-only by nature and every cube scopes its own `sql()` by tenant.
   */
  grants: {
    owner: can => {
      can('manage', DASHBOARD_SUBJECT)
      can('read', ANALYTICS_SUBJECT)
    },
    admin: can => {
      can('manage', DASHBOARD_SUBJECT)
      can('read', ANALYTICS_SUBJECT)
    },
    support: can => {
      can('manage', DASHBOARD_SUBJECT)
      can('read', ANALYTICS_SUBJECT)
    },
    member: can => {
      can('read', DASHBOARD_SUBJECT)
      can('read', ANALYTICS_SUBJECT)
    },
  },
  /** Dashboards and notebooks are restrictable to groups (D29) — see `./visibility.ts`. */
  visibilityResources: [analyticsPageVisibility, analyticsNotebookVisibility],
  /**
   * Post-commit, idempotent, best-effort — each try/caught by the host, so neither may ever break
   * sign-up. The kit hands them its own shapes; `HookCtx` / `SeedCtx` is what the bodies read.
   */
  hooks: {
    onTenantCreated: (db, tenant, userId, features, { units }) =>
      onTenantCreated({ db, tenant, tenantId: tenant.id, userId, features, units }),
    seedDemo: (db, ctx) =>
      seedDemo({
        db,
        tenantId: ctx.tenantId,
        ownerId: ctx.ownerId,
        demoId: ctx.demoId,
        log: ctx.log,
        units: ctx.units,
      }),
  },
} satisfies ServerPlugin<typeof analyticsShared>

/**
 * What a CONTRIBUTING plugin imports (D31 decision 6) — cubes, fact tables, dashboard templates and
 * cube-isolation cases, typed here and `unknown[]` at the core boundary. Published deliberately:
 * these are part of the four-entry API surface this plugin's semver covers.
 */
export {
  ANALYTICS_EXTENSION_KEYS,
  type AnalyticsContribution,
  analyticsExtensions,
} from './extensions'
export type { CubeIsolationCase, IsolationRows, IsolationSide } from './testing'
