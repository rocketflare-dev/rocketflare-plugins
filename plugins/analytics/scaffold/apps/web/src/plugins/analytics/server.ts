/**
 * `analytics` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./server`, which names no
 * routes) with the scaffold's routes attached by `withRoutes`. The server barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back. `/cubejs-api` is not attached here: drizzle-cube's protocol router is the
 * engine's own mount, the query surface its tenant-isolation test proves.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { analyticsExtensions as contribute } from '@rocketflare/plugin-analytics/contracts'
import { analyticsEngine } from '@rocketflare/plugin-analytics/server'
import { analyticsPagesRouter } from './api/routes/analytics-pages'
import { analyticsDashboardTemplates } from './dashboards'

export const analyticsServer = withRoutes(analyticsEngine, {
  mounts: [['/api/analytics', analyticsPagesRouter]],
  /**
   * The plugin's own dashboard templates, contributed to its own extension key exactly as another
   * plugin contributes one. They are examples (scaffold, `./dashboards/`), so the engine's
   * template registry (the package's `services/dashboard-templates.ts`) never imports them: it
   * reads every contribution through `extensions(ctx, key)`, this one first. The builder is the
   * contracts' (a leaf module).
   */
  extensions: contribute({ dashboardTemplates: analyticsDashboardTemplates }),
})
