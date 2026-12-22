/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (the package's `./public`).
 *
 * The dashboard routes (`api/**`), the pages (`ui/pages/**`), the assembly (`server.ts`, `ui.ts`:
 * the route table, nav and Home link), the example dashboard templates (`dashboards/**`), the CLI
 * commands and the tests that drive them are SCAFFOLD — the example an app is handed to rewrite.
 * This package is the ENGINE: the cubes and their `/cubejs-api` router, the fact tables, the jobs,
 * the cron, the tools, the services, the hooks and components. A scaffold file imports the engine
 * only from here (or `./ui/public`, `./ui/public-light`, `./contracts`, `./testing`), and the engine
 * never imports the scaffold: the assembly attaches the routes, pages and templates to it.
 *
 * So this file lists what the example is allowed to call: the services a route calls with the
 * request context whole, the template type the examples are written against, and the tables its
 * tests read. It is not the door OTHER plugins use — that is the package's `./server`.
 */

export {
  analyticsNotebookGroups,
  analyticsNotebooks,
  analyticsPageGroups,
  analyticsPages,
} from './schema'
export type { DashboardTemplate } from './services/dashboard-templates'
export {
  createAnalyticsNotebookAs,
  deleteAnalyticsNotebookAs,
  getAnalyticsNotebookAs,
  listAnalyticsNotebooksAs,
  setAnalyticsNotebookVisibilityAs,
  updateAnalyticsNotebookAs,
} from './services/notebooks'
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
