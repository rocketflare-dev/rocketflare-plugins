/**
 * `freeagent` — the UI entry: the engine's UI half (its contracts and query keys). The page and
 * its nav item are scaffold, attached by the app's `ui.ts` assembly through
 * `withPages`, through `lazy()` so it does not ride in the main bundle.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { freeagentShared } from '../contracts/index'
import { freeagentQueryKeys } from './query-keys'

export const freeagentUiEngine = {
  shared: freeagentShared,
  queryKeys: freeagentQueryKeys,
} satisfies Omit<UiPlugin<typeof freeagentShared>, 'routes'>
