/**
 * `freeagent` — the UI entry: the engine's UI half (its contracts and query keys). The page, its
 * nav item and the settings tab are scaffold, attached by the app's `ui.ts` assembly through
 * `withPages`, each page through `lazy()` so none of it rides in the main bundle.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { freeagentShared } from '../contracts/index'
import { freeagentQueryKeys } from './query-keys'

export const freeagentUiEngine = {
  shared: freeagentShared,
  queryKeys: freeagentQueryKeys,
} satisfies Omit<UiPlugin<typeof freeagentShared>, 'routes'>
