/**
 * `analytics` — the plugin's UI entry (D31, Phase C).
 *
 * **This file ships in the MAIN bundle**, because `App.tsx`, `SideNav` and `Home` import the barrel
 * that imports it, for every reader — including the ones who never open a dashboard. So it wires
 * things up and nothing else: the pages, the nav item and the Home quick link come from the UI
 * mount (`./routes.ts`, scaffold), where every page arrives as `lazy(() => import(...))`, which is
 * what keeps drizzle-cube, recharts, d3 and react-grid-layout out of the shell and inside the
 * analytics chunk (`tests/config/plugins.test.ts` reads this file's SOURCE and enforces both
 * halves).
 *
 * The only host module it may import is `@/plugins/api/ui-wiring` — the WIRING half of the UI kit,
 * which is types, one helper and one hook. The COMPONENTS half (`@/plugins/api/ui`) is deliberately
 * unreachable from here; that is for a lazy PAGE, which ships in its own chunk.
 */
import { analyticsShared } from '@rocketflare/shared/plugins/analytics/index'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { analyticsQueryKeys } from './query-keys'
import { ANALYTICS_GUARD, analyticsHomeLinks, analyticsNav, analyticsRoutes } from './routes'

export { ANALYTICS_GUARD }

export const analyticsUi = {
  shared: analyticsShared,
  routes: analyticsRoutes,
  nav: analyticsNav,
  homeLinks: analyticsHomeLinks,
  queryKeys: analyticsQueryKeys,
} satisfies UiPlugin<typeof analyticsShared>
