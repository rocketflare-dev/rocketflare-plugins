/**
 * `analytics` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./ui`, which names no
 * pages) with the scaffold's pages attached by `withPages`. The UI barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * It attaches the five pages' routes, the two nav items and the Home quick link. **It ships in the
 * MAIN bundle**, as the engine's UI half does, so it is wiring only: every page arrives as
 * `lazy(() => import(...))`, which is what keeps drizzle-cube, recharts, d3 and react-grid-layout out of the shell and inside the
 * analytics chunks — and the only kit module it may import is `@rocketflare/kit-sdk/ui-wiring`.
 *
 * The nav items, the Home quick link and every route share ONE guard object, so a link can
 * never point at a page its reader cannot open. `read Analytics` is every member's (§8): pages are
 * tenant-shared and row scoping is inside every cube; editing is gated per control by
 * `manage Dashboard`.
 */

import { ChartBarIcon, SparklesIcon } from '@heroicons/react/24/outline'
import type { NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import { withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { analyticsUiEngine } from '@rocketflare/plugin-analytics/ui'
import { lazy } from 'react'

const DashboardListPage = lazy(() => import('./ui/pages/DashboardListPage'))
const DashboardViewPage = lazy(() => import('./ui/pages/DashboardViewPage'))
const QueryBuilderPage = lazy(() => import('./ui/pages/QueryBuilderPage'))
const NotebookListPage = lazy(() => import('./ui/pages/NotebookListPage'))
const NotebookViewPage = lazy(() => import('./ui/pages/NotebookViewPage'))

/** One const for the nav items, the Home quick link and every route. */
export const ANALYTICS_GUARD: NavGuard = { action: 'read', subject: 'Analytics' }

export const analyticsRoutes = [
  { path: '/analytics', Component: DashboardListPage, guard: ANALYTICS_GUARD },
  // React Router v6 ranks a static segment above a dynamic one, so `/explore` wins over
  // `:pageId` whatever order this array is in.
  { path: '/analytics/explore', Component: QueryBuilderPage, guard: ANALYTICS_GUARD },
  { path: '/analytics/notebooks', Component: NotebookListPage, guard: ANALYTICS_GUARD },
  { path: '/analytics/notebooks/:id', Component: NotebookViewPage, guard: ANALYTICS_GUARD },
  { path: '/analytics/:pageId', Component: DashboardViewPage, guard: ANALYTICS_GUARD },
]

// No `before`, so it lands above the kit's "Organisation" group — where analytics sat when it
// was part of the kit.
export const analyticsNav = [
  {
    items: [
      { to: '/analytics', label: 'Analytics', icon: ChartBarIcon, guard: ANALYTICS_GUARD },
      {
        to: '/analytics/notebooks',
        label: 'Notebooks',
        icon: SparklesIcon,
        guard: ANALYTICS_GUARD,
      },
    ],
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

export const analyticsUi = withPages(analyticsUiEngine, {
  routes: analyticsRoutes,
  nav: analyticsNav,
  homeLinks: analyticsHomeLinks,
})
