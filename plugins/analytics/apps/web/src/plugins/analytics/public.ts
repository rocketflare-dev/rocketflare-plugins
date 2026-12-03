/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`plugin.json` `entries.server`).
 *
 * The manifest sorts every file: the dashboard routes (`api/**`), the pages (`ui/pages/**`), the
 * nav and route table (`ui/routes.ts`), the example dashboard templates (`dashboards/**`), the CLI
 * commands and the tests that drive them are SCAFFOLD — the example an app is handed to rewrite
 * when plugins move into packages. Everything else is ENGINE, the part that becomes the sealed
 * package: the cubes and their `/cubejs-api` router, the fact tables, the jobs, the cron, the
 * tools, the services, the hooks and components. A scaffold file imports the engine only from here
 * (or `ui/public.ts`, or the shared contracts), and the engine imports the scaffold only through
 * the two mounts (`api/mount.ts`, `ui/routes.ts`); `pnpm plugin check` warns on any other edge.
 *
 * So this file lists what the example is allowed to call: the services a route calls with the
 * request context whole, the template type the examples are written against, and the tables its
 * tests read. It is not the door OTHER plugins use — that is the plugin's server entry,
 * `./index.ts`.
 */

export { analyticsPageGroups, analyticsPages } from './db/schema'
export type { DashboardTemplate } from './services/dashboard-templates'
export {
  analyticsFactStatusAs,
  createAnalyticsPageAs,
  deleteAnalyticsPageAs,
  getAnalyticsPageAs,
  listAnalyticsPagesAs,
  listAnalyticsTemplatesAs,
  recreateAnalyticsTemplatesAs,
  refreshAnalyticsFactsAs,
  resetAnalyticsPageAs,
  setAnalyticsPageVisibilityAs,
  updateAnalyticsPageAs,
} from './services/pages'
