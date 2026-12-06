/**
 * The template type, from the engine (`../services/dashboard-templates.ts`), through the plugin's
 * server entry for its scaffold. A template is pure data the engine reads through its
 * `analytics:dashboardTemplates` extension key; this folder holds the plugin's own EXAMPLES of
 * one. Type-only, so the browser (which imports `./registry`) never loads the server entry.
 */
export type { DashboardTemplate } from '@rocketflare/plugin-analytics/public'
