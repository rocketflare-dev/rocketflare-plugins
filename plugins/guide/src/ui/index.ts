/**
 * `guide` — the UI entry. Ships in the main bundle, so it wires and nothing else: the lazy
 * reader at `/guide`, a nav item and a Home link (all three from `./routes.ts`, the UI half's
 * mount), the header's `?` button (its own lazy chunk) and the query families. No guard: every
 * signed-in member of an organisation reads the guide (the server decides which pages); the shell
 * already requires sign-in and a tenant.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { lazy } from 'react'
import { guideShared } from '../contracts/index'
import { guideQueryKeys } from './query-keys'

const GuideHeaderButton = lazy(() => import('./header/GuideHeaderButton'))

export const guideUiEngine = {
  shared: guideShared,
  header: [{ id: 'ask', Component: GuideHeaderButton, placement: 'end' }],
  queryKeys: guideQueryKeys,
} satisfies Omit<UiPlugin<typeof guideShared>, 'routes'>
