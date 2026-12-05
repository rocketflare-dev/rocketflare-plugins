/**
 * This plugin's own dashboard templates (D19), as the engine takes them. They are EXAMPLES — the
 * scaffold an app rewrites, as it rewrites the routes and pages — so the engine never imports
 * them: the plugin's `ServerPlugin` contributes this list under its own
 * `analytics:dashboardTemplates` extension key, through its assembly (`../server.ts`), exactly as
 * another installed plugin contributes one. The registry that composes every contribution, and
 * seeds, resets and lists templates, is the engine's: `DASHBOARD_TEMPLATES(ctx)`, `getTemplate`,
 * `listTemplates` in the package's `src/services/dashboard-templates.ts`.
 *
 * An app with dashboards of its own adds a category as a sibling folder of `./general-templates`
 * and spreads it into `ANALYTICS_TEMPLATES` in `./registry.ts`; deleting every example leaves
 * the registry empty, which is allowed. Layout rules: `./DASHBOARD_PATTERNS.md`.
 */
import { ANALYTICS_TEMPLATES } from './registry'
import type { DashboardTemplate } from './types'

/** What this plugin contributes under `analytics:dashboardTemplates`, in nav order of the map. */
export const analyticsDashboardTemplates: readonly DashboardTemplate[] =
  Object.values(ANALYTICS_TEMPLATES)

export { ANALYTICS_TEMPLATES, getTemplate, sortTemplates } from './registry'
export type { DashboardTemplate }
