/**
 * `analytics` — the plugin's UI entry (D31, Phase C).
 *
 * **This file ships in the MAIN bundle**, because `App.tsx`, `SideNav` and `Home` import the barrel
 * that imports it, for every reader — including the ones who never open a dashboard. So it wires
 * things up and nothing else: the pages, the nav item and the Home quick link are attached by the
 * app's UI assembly (`apps/web/src/plugins/analytics/ui.ts`, scaffold, `withPages`), where every
 * page arrives as `lazy(() => import(...))`, which is what keeps drizzle-cube, recharts, d3 and
 * react-grid-layout out of the shell and inside the analytics chunk.
 *
 * The only kit module it may import is `@rocketflare/kit-sdk/ui-wiring` — the WIRING half of the
 * UI kit, which is types, one helper and one hook. The COMPONENTS half
 * (`@rocketflare/kit-sdk/ui-kit`) is for a lazy PAGE, which ships in its own chunk.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { analyticsShared } from '../contracts/index'
import { analyticsQueryKeys } from './query-keys'

export const analyticsUiEngine = {
  shared: analyticsShared,
  queryKeys: analyticsQueryKeys,
} satisfies Omit<UiPlugin<typeof analyticsShared>, 'routes'>
