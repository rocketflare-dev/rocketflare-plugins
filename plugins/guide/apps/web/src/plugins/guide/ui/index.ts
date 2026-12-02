/**
 * `guide` — the UI entry. Ships in the main bundle, so it wires and nothing else: the lazy
 * reader at `/guide`, a nav item and a Home link (all three from `./routes.ts`, the UI half's
 * mount), the header's `?` button (its own lazy chunk) and the query families. No guard: every
 * signed-in member of an organisation reads the guide (the server decides which pages); the shell
 * already requires sign-in and a tenant.
 */
import { guideShared } from '@rocketflare/shared/plugins/guide/index'
import { lazy } from 'react'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { guideQueryKeys } from './query-keys'
// The reader is scaffold, reached through its one mount; the header button is engine.
import { guideHomeLinks, guideNav, guideRoutes } from './routes'

const GuideHeaderButton = lazy(() => import('./header/GuideHeaderButton'))

export const guideUi = {
  shared: guideShared,
  routes: guideRoutes,
  nav: guideNav,
  homeLinks: guideHomeLinks,
  header: [{ id: 'ask', Component: GuideHeaderButton, placement: 'end' }],
  queryKeys: guideQueryKeys,
} satisfies UiPlugin<typeof guideShared>
