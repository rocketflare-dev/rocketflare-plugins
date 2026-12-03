/**
 * The server half's MOUNT (`plugin.json` `scaffold.mounts.server`): the one file through which the
 * plugin's engine (`../index.ts`, the `ServerPlugin`) reaches its scaffold — the dashboard routes,
 * and the example dashboard templates the plugin contributes to its own
 * `analytics:dashboardTemplates` extension key. Both are the example an app rewrites, and the
 * engine names neither but here, so the boundary between the two is one import wide.
 *
 * `/cubejs-api` is not here: its router is engine (`../cubes/api.ts`).
 */
export { analyticsDashboardTemplates } from '../dashboards'
export { analyticsPagesRouter } from './routes/analytics-pages'
