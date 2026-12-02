/**
 * The UI half's MOUNT (`plugin.json` `scaffold.mounts.ui`): the three pages' routes, the nav item
 * and the Home quick link — the one file through which the plugin's engine (`./index.ts`, the
 * `UiPlugin`) reaches its pages. The pages are scaffold — the example an app rewrites — so the
 * boundary is one import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically),
 * so the same rule holds here: wiring only, every page arrives as `lazy(() => import(...))` — which
 * is what keeps drizzle-cube, recharts, d3 and react-grid-layout out of the shell and inside the
 * analytics chunks — and the only host module it may import is `@/plugins/api/ui-wiring`.
 *
 * The nav item, the Home quick link and all three routes share ONE guard object, so a link can
 * never point at a page its reader cannot open. `read Analytics` is every member's (§8): pages are
 * tenant-shared and row scoping is inside every cube; editing is gated per control by
 * `manage Dashboard`.
 */
import { ChartBarIcon } from '@heroicons/react/24/outline'
import { lazy } from 'react'
import type { NavGuard } from '@/plugins/api/ui-wiring'

const DashboardListPage = lazy(() => import('./pages/DashboardListPage'))
const DashboardViewPage = lazy(() => import('./pages/DashboardViewPage'))
const QueryBuilderPage = lazy(() => import('./pages/QueryBuilderPage'))

/** One const for the nav item, the Home quick link and all three routes. */
export const ANALYTICS_GUARD: NavGuard = { action: 'read', subject: 'Analytics' }

export const analyticsRoutes = [
  { path: '/analytics', Component: DashboardListPage, guard: ANALYTICS_GUARD },
  // React Router v6 ranks a static segment above a dynamic one, so `/explore` wins over
  // `:pageId` whatever order this array is in.
  { path: '/analytics/explore', Component: QueryBuilderPage, guard: ANALYTICS_GUARD },
  { path: '/analytics/:pageId', Component: DashboardViewPage, guard: ANALYTICS_GUARD },
]

// No `before`, so it lands above the kit's "Organisation" group — where analytics sat when it
// was part of the kit.
export const analyticsNav = [
  {
    items: [{ to: '/analytics', label: 'Analytics', icon: ChartBarIcon, guard: ANALYTICS_GUARD }],
  },
]

export const analyticsHomeLinks = [
  {
    to: '/analytics',
    label: 'Analytics',
    description: 'Dashboards over this organisation',
    icon: ChartBarIcon,
    guard: ANALYTICS_GUARD,
  },
]
